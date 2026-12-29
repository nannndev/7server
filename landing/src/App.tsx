// 7Server landing page. Copy rules: every claim is something the product does today; nothing about
// pricing, users, uptime or features that are not built.
import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Bot, Boxes, Check, ChevronLeft, ChevronRight, Clock, Copy, Cpu, Database,
  Download, Expand, EyeOff, FileText, GitBranch, Globe, HardDrive, KeyRound, Languages, Layers, Lock, Moon, Network, Server,
  ShieldCheck, Sparkles, Sun, Terminal, Wrench, X
} from 'lucide-react';
import { Analytics } from '@vercel/analytics/react';
import { AgentlessBench } from './figure/AgentlessBench';
import { GithubIcon, DiscordIcon, ProviderBrandIcon } from './components/BrandIcons';
import { ChangelogPage, ContributorsPage, PrivacyPage, SupportPage } from './pages';
import { COPY, type Lang } from './i18n';

const REPO = 'https://github.com/nannndev/7server';
const DISCORD = 'https://discord.gg/AF2Hc56t3N';
const LOGO = '/icons/icon-opt2-server-blade.png';

let cachedStats: { stars: number | null } = {
  stars: null,
};
let statsFetched = false;

function useProjectStats() {
  const [stats, setStats] = useState(cachedStats);

  useEffect(() => {
    if (statsFetched) {
      setStats(cachedStats);
      return;
    }
    statsFetched = true;

    fetch('https://api.github.com/repos/nannndev/7server')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.stargazers_count === 'number') {
          cachedStats = { ...cachedStats, stars: d.stargazers_count };
          setStats({ ...cachedStats });
        }
      })
      .catch(() => {});
  }, []);

  return stats;
}

const Logo = ({ size = 28 }: { size?: number }) => (
  <img src={LOGO} alt="" width={size} height={size} className="rounded-[22%] shadow-sm" style={{ width: size, height: size }} />
);

// ---------------------------------------------------------------- hooks & helpers
function useReveal(route = '', dep: unknown = '') {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('.reveal');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((e) => e.setAttribute('data-shown', ''));
      return;
    }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.setAttribute('data-shown', '');
        io.unobserve(e.target);
      }
    }), { rootMargin: '0px 0px -6% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [route, dep]);
}

function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const toggle = (ev?: { clientX?: number; clientY?: number }) => {
    const next = theme === 'dark' ? 'light' : 'dark';
    const apply = () => {
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('7server-theme', next); } catch { /* private mode */ }
      setTheme(next);
    };

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startVT = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;
    if (reduced || typeof startVT !== 'function') {
      apply();
      return;
    }

    const patterns = ['radial-grid', 'diagonal-blinds'] as const;
    const activeFx = patterns[Math.floor(Math.random() * patterns.length)];
    const x = typeof ev?.clientX === 'number' && ev.clientX > 0 ? ev.clientX : window.innerWidth / 2;
    const y = typeof ev?.clientY === 'number' && ev.clientY > 0 ? ev.clientY : window.innerHeight / 2;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    const root = document.documentElement;
    root.style.setProperty('--tx', `${x}px`);
    root.style.setProperty('--ty', `${y}px`);
    root.style.setProperty('--tr', `${Math.ceil(r)}px`);
    root.dataset.themeFx = activeFx;

    const overlay = document.createElement('div');
    overlay.className = 'theme-fx-overlay';
    overlay.dataset.fx = activeFx;
    document.body.appendChild(overlay);

    const transition = startVT.call(document, apply);
    transition.finished.finally(() => {
      delete root.dataset.themeFx;
      overlay.remove();
    });
  };
  return { theme, toggle };
}

function useLang() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem('7server-lang');
      if (saved === 'id' || saved === 'en') return saved;
    } catch { /* ignore */ }
    return 'en';
  });
  const toggleLang = () => {
    const next: Lang = lang === 'en' ? 'id' : 'en';
    try { localStorage.setItem('7server-lang', next); } catch { /* ignore */ }
    setLang(next);
  };
  return { lang, toggleLang };
}

const v = (i: number) => ({ ['--i' as string]: i });

// Screenshots exist in both themes (public/screenshots/<page>-dark.png / -light.png); follow the page theme.
function useShot() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(document.documentElement.dataset.theme || 'dark'));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return (src: string) => src.replace(/\.png$/, theme === 'light' ? '-light.png' : '-dark.png');
}

function CopyLine({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="well flex items-center gap-3 rounded-xl px-4 py-3 font-mono text-[13px]">
      <span aria-hidden style={{ color: 'var(--accent)' }}>$</span>
      <code className="flex-1 overflow-x-auto whitespace-nowrap" style={{ color: 'var(--anatomy-strong)' }}>{text}</code>
      <button
        type="button"
        onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); }}
        aria-label={`Copy: ${label}`}
        className="shrink-0 rounded-md p-1.5 transition-colors hover:bg-[var(--line)]"
        style={{ color: 'var(--anatomy-muted)' }}
      >
        {done ? <Check className="h-4 w-4" style={{ color: 'var(--accent)' }} /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

const Eyebrow = ({ children }: { children: ReactNode }) => (
  <p className="reveal mb-3 font-mono text-[11px] uppercase tracking-[0.14em]" style={{ color: 'var(--accent)' }}>{children}</p>
);
const H2 = ({ children }: { children: ReactNode }) => (
  <h2 className="reveal text-balance text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--anatomy-strong)', ...v(1) }}>{children}</h2>
);
const Lead = ({ children }: { children: ReactNode }) => (
  <p className="reveal mt-4 max-w-2xl text-pretty text-base leading-relaxed sm:text-lg" style={v(2)}>{children}</p>
);

// ---------------------------------------------------------------- Lightbox Modal
function Lightbox({
  item,
  onClose,
  closeLabel,
}: {
  item: { src: string; title: string; route?: string } | null;
  onClose: () => void;
  closeLabel: string;
}) {
  const shot = useShot();
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-md sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <div
        className="metal relative flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--line)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex gap-1.5" aria-hidden>
              <span className="h-2.5 w-2.5 rounded-full bg-red-500/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
            </div>
            <span className="truncate text-sm font-semibold" style={{ color: 'var(--anatomy-strong)' }}>
              {item.title}
            </span>
            {item.route && (
              <span className="hidden rounded-md border px-2 py-0.5 font-mono text-[11px] sm:inline-block" style={{ borderColor: 'var(--line)', color: 'var(--anatomy-muted)' }}>
                {item.route}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--line)]"
            style={{ borderColor: 'var(--line)', color: 'var(--anatomy-strong)' }}
          >
            <X className="h-3.5 w-3.5" /> Esc
          </button>
        </div>
        <div className="overflow-auto bg-black/50 p-2 sm:p-4">
          <img
            src={shot(item.src)}
            alt={item.title}
            className="mx-auto max-h-[80vh] w-auto rounded-lg object-contain shadow-2xl"
          />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- sections
function Nav({ lang, toggleLang }: { lang: Lang; toggleLang: () => void }) {
  const { theme, toggle } = useTheme();
  const { stars } = useProjectStats();
  const t = COPY[lang].nav;
  return (
    <header className="sticky top-0 z-40 border-b backdrop-blur-md" style={{ borderColor: 'var(--line)', background: 'color-mix(in srgb, var(--anatomy-page) 82%, transparent)' }}>
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <a href="#top" className="flex items-center gap-2 font-semibold" style={{ color: 'var(--anatomy-strong)' }}>
          <Logo />
          7Server
        </a>
        <nav className="hidden items-center gap-6 text-sm md:flex" aria-label="Sections">
          {[
            ['#how', t.how],
            ['#features', t.features],
            ['#ai', t.ai],
            ['#security', t.security],
            ['#/changelog', 'Changelog'],
            ['https://nannndev.github.io/7server/', t.docs],
            ['#start', t.start],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              target={href.startsWith('http') ? '_blank' : undefined}
              rel={href.startsWith('http') ? 'noreferrer' : undefined}
              className="transition-colors hover:text-[var(--anatomy-strong)]"
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleLang}
            aria-label={lang === 'en' ? 'Switch language to Bahasa Indonesia' : 'Switch language to English'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-xs font-medium transition-colors hover:bg-[var(--line)]"
            style={{ borderColor: 'var(--line)', color: 'var(--anatomy-strong)' }}
          >
            <Languages className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span>{lang.toUpperCase()}</span>
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="relative grid h-9 w-9 place-items-center rounded-lg transition-colors hover:bg-[var(--line)]"
          >
            <Sun className="theme-icon absolute h-4 w-4" data-off={theme === 'dark' ? undefined : ''} />
            <Moon className="theme-icon absolute h-4 w-4" data-off={theme === 'dark' ? '' : undefined} />
          </button>
          <a href={DISCORD} target="_blank" rel="noopener noreferrer" className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors hover:bg-[var(--line)] hover:text-[#5865F2] sm:flex" title="Join 7Server Discord Community">
            <DiscordIcon className="h-4 w-4" /> Discord
          </a>
          <a href={REPO} target="_blank" rel="noopener noreferrer" className="hidden items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-[var(--line)] sm:flex">
            <GithubIcon className="h-4 w-4" /> GitHub
            {stars !== null && stars > 0 && (
              <span className="rounded-full bg-[var(--line)] px-2 py-0.5 text-[11px] font-mono text-[var(--anatomy-muted)]">
                ★ {stars}
              </span>
            )}
          </a>
        </div>
      </div>
    </header>
  );
}

function Hero({
  lang,
  onZoom,
}: {
  lang: Lang;
  onZoom: (item: { src: string; title: string; route?: string }) => void;
}) {
  const shot = useShot();
  const t = COPY[lang].hero;
  const showcase = COPY[lang].showcase;
  const [catIdx, setCatIdx] = useState(0);
  const [screenIdx, setScreenIdx] = useState(0);

  const category = showcase.categories[catIdx] || showcase.categories[0];
  const screen = category.screens[screenIdx] || category.screens[0];
  const totalScreens = showcase.categories.reduce((sum, c) => sum + c.screens.length, 0);
  const globalIndex =
    showcase.categories.slice(0, catIdx).reduce((sum, c) => sum + c.screens.length, 0) + screenIdx + 1;

  const selectCategory = (idx: number) => {
    setCatIdx(idx);
    setScreenIdx(0);
  };

  const stepScreen = (dir: -1 | 1) => {
    const nextScreenIdx = screenIdx + dir;
    if (nextScreenIdx >= 0 && nextScreenIdx < category.screens.length) {
      setScreenIdx(nextScreenIdx);
    } else if (dir === 1) {
      const nextCat = (catIdx + 1) % showcase.categories.length;
      setCatIdx(nextCat);
      setScreenIdx(0);
    } else {
      const prevCat = (catIdx - 1 + showcase.categories.length) % showcase.categories.length;
      setCatIdx(prevCat);
      setScreenIdx(showcase.categories[prevCat].screens.length - 1);
    }
  };

  const catIcons = [Layers, Activity, Boxes, Terminal, Sparkles, ShieldCheck];

  return (
    <section id="top" className="relative isolate mx-auto max-w-6xl px-4 pb-16 pt-14 sm:px-6 sm:pt-20">
      <div className="carbon" aria-hidden />
      <div className="max-w-3xl">
        <p className="metal reveal mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1 font-mono text-[11px]">
          <span className="led breathe h-1.5 w-1.5 rounded-full" /> {t.badge}
        </p>
        <h1 className="silver-text reveal text-balance text-4xl font-semibold leading-[1.06] tracking-tight sm:text-6xl" style={{ color: 'var(--anatomy-strong)', ...v(1) }}>
          {t.title}
        </h1>
        <p className="reveal mt-5 max-w-2xl text-pretty text-base leading-relaxed sm:text-lg" style={v(2)}>
          {t.lead}
        </p>
        <div className="reveal mt-7 flex flex-col gap-3 sm:flex-row sm:items-center" style={v(3)}>
          <a href="#start" className="btn-silver inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold">
            {t.ctaPrimary} <ArrowRight className="h-4 w-4" />
          </a>
          <a
            href="#how"
            className="metal inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold"
            style={{ color: 'var(--anatomy-strong)' }}
          >
            {t.ctaSecondary}
          </a>
          <div className="min-w-0 sm:ml-1 sm:flex-1 sm:max-w-md">
            <CopyLine text="curl -fsSL https://raw.githubusercontent.com/nannndev/7server/main/install.sh | sudo bash" label={t.quickInstall} />
          </div>
        </div>

        {/* Discord link */}
        <div className="reveal mt-5 flex flex-wrap items-center gap-3 text-xs font-mono sm:gap-4" style={{ color: 'var(--anatomy-muted)', ...v(3) }}>
          <a href={DISCORD} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:bg-[var(--line)] hover:text-[#5865F2]">
            <DiscordIcon className="h-3.5 w-3.5 text-[#5865F2]" />
            <span>{t.communityLabel}</span>
          </a>
        </div>
      </div>

      {/* Unified Interactive Dashboard Explorer (all 6 categories, 24 screens — single showcase) */}
      <div id="showcase" className="core-glow reveal mt-12 scroll-mt-20" style={v(4)}>
        {/* Single-row Category Bar */}
        <div
          className="mb-3 flex items-center gap-1.5 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Dashboard categories"
        >
          {showcase.categories.map((cat, idx) => {
            const Icon = catIcons[idx] || Layers;
            const active = idx === catIdx;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectCategory(idx)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-all ${
                  active ? 'btn-silver font-semibold' : 'metal hover:text-[var(--anatomy-strong)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{cat.label}</span>
                <span className="font-mono text-[10px] opacity-70">{cat.screens.length}</span>
              </button>
            );
          })}
        </div>

        <div className="metal overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--line)' }}>
          {/* Window Chrome + Sub-view Switcher */}
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5"
            style={{ borderColor: 'var(--line)', background: 'color-mix(in srgb, var(--anatomy-page) 55%, transparent)' }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex shrink-0 gap-1.5" aria-hidden>
                <span className="h-2.5 w-2.5 rounded-full bg-zinc-600/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-zinc-600/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-zinc-600/80" />
              </div>
              <div className="well hidden min-w-0 items-center gap-2 rounded-lg px-2.5 py-1 font-mono text-[11px] sm:flex">
                <span className="led h-1.5 w-1.5 shrink-0 rounded-full" />
                <span className="shrink-0" style={{ color: 'var(--anatomy-muted)' }}>127.0.0.1:5001</span>
                <span style={{ color: 'var(--line-strong)' }}>/</span>
                <span className="truncate" style={{ color: 'var(--anatomy-strong)' }}>{screen.route}</span>
              </div>
            </div>

            {category.screens.length > 1 && (
              <div
                className="flex max-w-full items-center gap-1 overflow-x-auto"
                role="tablist"
                aria-label="Category views"
              >
                {category.screens.map((sc, sIdx) => {
                  const isSelected = sIdx === screenIdx;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => setScreenIdx(sIdx)}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                        isSelected
                          ? 'btn-silver font-semibold'
                          : 'well opacity-80 hover:opacity-100 hover:text-[var(--anatomy-strong)]'
                      }`}
                    >
                      {sc.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Screenshot Canvas */}
          <div
            className="group relative cursor-zoom-in overflow-hidden border-b bg-black/40"
            style={{ borderColor: 'var(--line)' }}
            onClick={() => onZoom({ src: screen.image, title: screen.title, route: screen.route })}
          >
            <img
              key={screen.image}
              src={shot(screen.image)}
              alt={screen.title}
              className="block w-full object-cover transition-transform duration-500 group-hover:scale-[1.005]"
              loading="eager"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onZoom({ src: screen.image, title: screen.title, route: screen.route });
              }}
              className="metal absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium opacity-90 shadow-lg transition-opacity group-hover:opacity-100"
              style={{ color: 'var(--anatomy-strong)' }}
            >
              <Expand className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              {showcase.zoomHint}
            </button>
          </div>

          {/* Caption, Highlights & Prev/Next Controls */}
          <div className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:px-6 sm:py-5">
            <div className="min-w-0 max-w-2xl">
              <h2 className="text-base font-semibold sm:text-lg" style={{ color: 'var(--anatomy-strong)' }}>
                {screen.title}
              </h2>
              <p className="mt-1 text-sm leading-relaxed">{screen.caption}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {screen.highlights.map((h) => (
                  <span
                    key={h}
                    className="well inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-[11px]"
                    style={{ color: 'var(--anatomy-strong)' }}
                  >
                    <span className="led h-1.5 w-1.5 rounded-full" />
                    {h}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
              <span className="mr-1 font-mono text-xs" style={{ color: 'var(--anatomy-muted)' }}>
                {globalIndex} / {totalScreens}
              </span>
              <button
                type="button"
                onClick={() => stepScreen(-1)}
                aria-label="Previous screenshot"
                className="metal inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:text-[var(--anatomy-strong)]"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => stepScreen(1)}
                aria-label="Next screenshot"
                className="metal inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:text-[var(--anatomy-strong)]"
              >
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- How It Works (Interactive Architecture & Step Studio)
function HowItWorks({
  lang,
  onZoom,
}: {
  lang: Lang;
  onZoom: (item: { src: string; title: string; route?: string }) => void;
}) {
  const shot = useShot();
  const t = COPY[lang].how;
  const [activeStep, setActiveStep] = useState(0);
  const [mode, setMode] = useState<'workflow' | 'bench'>('workflow');
  const step = t.steps[activeStep] || t.steps[0];

  const archIcons = [Server, KeyRound, Cpu];

  return (
    <section id="how" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
        <div>
          <Eyebrow>{t.eyebrow}</Eyebrow>
          <H2>{t.title}</H2>
          <Lead>{t.lead}</Lead>
        </div>
        <div
          className="reveal inline-flex self-start rounded-xl border p-1"
          style={{ borderColor: 'var(--line)' }}
          role="tablist"
          aria-label="How it works view mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'workflow'}
            onClick={() => setMode('workflow')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all ${mode === 'workflow' ? 'btn-silver font-semibold' : 'hover:text-[var(--anatomy-strong)]'
              }`}
          >
            {t.modeWorkflow}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'bench'}
            onClick={() => setMode('bench')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all ${mode === 'bench' ? 'btn-silver font-semibold' : 'hover:text-[var(--anatomy-strong)]'
              }`}
          >
            {t.modeBench}
          </button>
        </div>
      </div>

      {/* 3-Node Architecture Pipeline Bar */}
      <div className="metal reveal mt-10 rounded-2xl p-4 sm:p-6">
        <div className="grid gap-4 md:grid-cols-3">
          {t.archNodes.map((node, i) => {
            const Icon = archIcons[i] || Server;
            return (
              <div key={node.step} className="relative flex flex-col justify-between rounded-xl border p-4" style={{ borderColor: 'var(--line)', background: 'color-mix(in srgb, var(--anatomy-page) 45%, transparent)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                    <span className="led h-1.5 w-1.5 rounded-full" />
                    {node.step}
                  </span>
                  <Icon className="h-4 w-4" style={{ color: 'var(--anatomy-muted)' }} />
                </div>
                <div className="mt-3">
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--anatomy-strong)' }}>{node.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed">{node.sub}</p>
                </div>
                <div className="well mt-3 rounded-lg px-2.5 py-1.5 font-mono text-[11px]" style={{ color: 'var(--anatomy-strong)' }}>
                  {node.meta}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {mode === 'bench' ? (
        <div className="core-glow mt-8">
          <AgentlessBench />
        </div>
      ) : (
        /* Interactive 4-Step Walkthrough Studio */
        <div className="mt-8 grid gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Column: 4 Interactive Steps */}
          <div className="flex flex-col gap-3 lg:col-span-5" role="tablist" aria-label="How 7Server works steps">
            {t.steps.map((s, idx) => {
              const active = idx === activeStep;
              return (
                <button
                  key={s.n}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveStep(idx)}
                  className={`w-full rounded-2xl p-5 text-left transition-all ${active ? 'metal ring-1 ring-[var(--accent)]/50' : 'well opacity-75 hover:opacity-100'
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                      STEP {s.n} · {s.badge}
                    </span>
                    {active && <span className="led h-2 w-2 rounded-full" />}
                  </div>
                  <h3 className="mt-2 text-base font-semibold" style={{ color: 'var(--anatomy-strong)' }}>
                    {s.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed">
                    {s.summary}
                  </p>
                  {active && (
                    <ul className="mt-3.5 space-y-1.5 border-t pt-3 text-xs" style={{ borderColor: 'var(--line)' }}>
                      {s.details.map((d) => (
                        <li key={d} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                          <span style={{ color: 'var(--anatomy-strong)' }}>{d}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right Column: Live SSH Inspector + Corresponding Dashboard Screenshot */}
          <div className="metal flex flex-col overflow-hidden rounded-2xl lg:col-span-7">
            {/* Top Bar */}
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
              style={{ borderColor: 'var(--line)', background: 'color-mix(in srgb, var(--anatomy-page) 55%, transparent)' }}
            >
              <div className="flex items-center gap-2.5">
                <span className="rounded-md px-2 py-0.5 font-mono text-xs font-semibold" style={{ background: 'color-mix(in srgb, var(--accent) 18%, transparent)', color: 'var(--accent)' }}>
                  {step.n}
                </span>
                <span className="text-sm font-semibold" style={{ color: 'var(--anatomy-strong)' }}>
                  {step.screenshotTitle}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveStep((prev) => (prev - 1 + t.steps.length) % t.steps.length)}
                  aria-label="Previous step"
                  className="rounded-lg border p-1.5 transition-colors hover:bg-[var(--line)]"
                  style={{ borderColor: 'var(--line)', color: 'var(--anatomy-strong)' }}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-1 font-mono text-xs" style={{ color: 'var(--anatomy-muted)' }}>
                  {activeStep + 1} / {t.steps.length}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStep((prev) => (prev + 1) % t.steps.length)}
                  aria-label="Next step"
                  className="rounded-lg border p-1.5 transition-colors hover:bg-[var(--line)]"
                  style={{ borderColor: 'var(--line)', color: 'var(--anatomy-strong)' }}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Screenshot View */}
            <div
              className="group relative cursor-zoom-in overflow-hidden border-b bg-black/40"
              style={{ borderColor: 'var(--line)' }}
              onClick={() => onZoom({ src: step.screenshot, title: step.screenshotTitle, route: `Step ${step.n} · ${step.badge}` })}
            >
              <img
                key={step.screenshot}
                src={shot(step.screenshot)}
                alt={step.screenshotTitle}
                className="block w-full object-cover transition-transform duration-500 group-hover:scale-[1.01]"
                loading="lazy"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onZoom({ src: step.screenshot, title: step.screenshotTitle, route: `Step ${step.n} · ${step.badge}` });
                }}
                className="metal absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium opacity-90 shadow-md transition-opacity group-hover:opacity-100"
                style={{ color: 'var(--anatomy-strong)' }}
              >
                <Expand className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                {t.viewFullScreen}
              </button>
            </div>

            {/* Under the Hood SSH / Command Inspector */}
            <div className="p-4 sm:p-5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider" style={{ color: 'var(--anatomy-muted)' }}>
                  <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  {t.underTheHood} — {step.sshLabel}
                </span>
              </div>
              <div className="well space-y-2.5 rounded-xl p-3.5 font-mono text-xs">
                {step.sshCommands.map((item) => (
                  <div key={item.cmd}>
                    <div className="flex items-center gap-2" style={{ color: 'var(--anatomy-strong)' }}>
                      <span style={{ color: 'var(--accent)' }}>$</span>
                      <span className="break-all font-medium">{item.cmd}</span>
                    </div>
                    <pre className="mt-1 overflow-x-auto whitespace-pre-wrap pl-4 text-[11px] leading-relaxed" style={{ color: 'var(--anatomy-muted)' }}>
                      {item.out}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Features({ lang }: { lang: Lang }) {
  const itemsEn: { icon: typeof Activity; title: string; body: string }[] = [
    { icon: Activity, title: 'Fleet monitoring & 3D views', body: 'Track CPU, RAM, disk, and uptime across servers with history charts, 3D rack/matrix views, topology maps, and Discord/Telegram alerts.' },
    { icon: GitBranch, title: 'Git deploy & webhooks', body: 'Connect GitHub to deploy apps via Docker, Nixpacks, or PM2 with live logs, cancel support, deploy history, rollback, and auto-deploy webhooks.' },
    { icon: Boxes, title: 'Docker & Compose', body: 'Manage containers, images, and Compose stacks. Start, stop, restart, and read logs from one view.' },
    { icon: Globe, title: 'Nginx, SSL & DNS check', body: 'Configure Nginx sites with nginx -t checks, verify DNS A-records before issuing Let\'s Encrypt SSL, and map domains to local ports.' },
    { icon: Network, title: 'Cloudflare Tunnels & API', body: 'Expose local services behind NAT without opening firewall ports, and manage Cloudflare DNS, tunnels, SSL mode, and cache.' },
    { icon: Terminal, title: 'Browser terminal & SFTP', body: 'Multi-tab xterm.js SSH shell over WebSocket (htop, vim, nano work) plus an SFTP file browser and editor.' },
    { icon: Database, title: 'Database workbench', body: 'Connect to PostgreSQL, MySQL, MongoDB, Redis, and SQLite (including inside Docker). Browse tables, run queries, and view ER diagrams.' },
    { icon: HardDrive, title: 'Off-site S3 backups', body: 'Database and file backups on demand or on a schedule, copied to AWS S3, Cloudflare R2, Backblaze B2 or MinIO, with retention and one-click restore.' },
    { icon: Clock, title: 'Cron, systemd & PM2', body: 'Edit crontabs, manage systemd units and PM2 processes, and inspect high-CPU processes.' },
    { icon: Bot, title: 'Approval-gated AI assistant', body: 'Ask questions about any server. Read-only checks run automatically; commands that change the server wait for your click.' },
    { icon: Sparkles, title: 'AI check on every alert', body: 'Optional: when CPU, disk or a site alert fires, a read-only diagnostic runs and the AI sends the likely cause to Discord, Telegram or ntfy.' },
    { icon: Wrench, title: 'Fix failed deploys with AI', body: 'Send a failed deploy stage and its logs to the assistant to inspect the server and suggest a fix for your approval.' },
    { icon: KeyRound, title: 'SSH keys, UFW & Privacy Mode', body: 'Manage authorized_keys and UFW firewall rules (protects your active SSH port), plus a 1-click privacy blur for demos.' },
    { icon: Globe, title: 'Uptime & public status page', body: 'Check your own URLs next to nginx domains, see 24h / 7d uptime, and share a public status page that hides server names.' },
    { icon: ShieldCheck, title: 'Security update alerts', body: 'Every server is checked for pending apt security updates; the fleet view shows the count and an alert fires when patches are waiting.' },
  ];

  const itemsId: { icon: typeof Activity; title: string; body: string }[] = [
    { icon: Activity, title: 'Monitoring Fleet & Visual 3D', body: 'Pantau CPU, RAM, disk, dan uptime semua server lewat grafik riwayat, tampilan rak/matriks 3D, peta topologi, serta alert Discord & Telegram.' },
    { icon: GitBranch, title: 'Deploy Git & Webhook', body: 'Hubungkan GitHub untuk deploy lewat Docker, Nixpacks, atau PM2 dengan log live, tombol cancel, riwayat deploy, rollback, dan webhook auto-deploy.' },
    { icon: Boxes, title: 'Docker & Compose', body: 'Kelola container, image, dan stack Docker Compose. Start, stop, restart, dan baca log dari satu tempat.' },
    { icon: Globe, title: 'Nginx, SSL & Cek DNS', body: 'Atur site Nginx dengan validasi nginx -t, cek DNS A-record sebelum terbitkan SSL Let\'s Encrypt, dan arahkan domain ke port lokal.' },
    { icon: Network, title: 'Cloudflare Tunnel & API', body: 'Ekspos layanan lokal di balik NAT tanpa buka port firewall, serta kelola DNS, tunnel, mode SSL, dan cache Cloudflare.' },
    { icon: Terminal, title: 'Terminal Browser & SFTP', body: 'Shell SSH xterm.js multi-tab lewat WebSocket (mendukung htop, vim, nano) ditambah browser dan editor file SFTP.' },
    { icon: Database, title: 'Database Workbench', body: 'Terhubung ke PostgreSQL, MySQL, MongoDB, Redis, dan SQLite (termasuk di dalam Docker). Lihat tabel, jalankan query, dan diagram ER.' },
    { icon: HardDrive, title: 'Backup Off-site ke S3', body: 'Backup database dan file secara manual atau terjadwal, disalin ke AWS S3, Cloudflare R2, Backblaze B2, atau MinIO, lengkap dengan retensi dan restore sekali klik.' },
    { icon: Clock, title: 'Cron, Systemd & PM2', body: 'Edit jadwal crontab, kontrol layanan systemd dan worker PM2, serta cek proses yang memakai CPU tinggi.' },
    { icon: Bot, title: 'Asisten AI dengan Persetujuan', body: 'Tanya kondisi server mana pun. Pengecekan read-only berjalan otomatis; perintah yang mengubah server menunggu klik Anda.' },
    { icon: Sparkles, title: 'Cek AI Saat Alert Muncul', body: 'Opsional: saat alert CPU, disk, atau situs muncul, diagnostik read-only berjalan dan AI mengirim dugaan penyebabnya ke Discord, Telegram, atau ntfy.' },
    { icon: Wrench, title: 'Diagnosa Deploy Gagal', body: 'Kirim tahap deploy yang gagal beserta log-nya ke asisten AI untuk dicek dan diusulkan perbaikannya.' },
    { icon: KeyRound, title: 'SSH Key, UFW & Mode Privasi', body: 'Kelola authorized_keys dan aturan firewall UFW (melindungi port SSH aktif), plus tombol blur privasi untuk demo/rekaman.' },
    { icon: Globe, title: 'Uptime & Halaman Status Publik', body: 'Pantau URL sendiri di samping domain nginx, lihat uptime 24 jam / 7 hari, dan bagikan halaman status publik tanpa menampilkan nama server.' },
    { icon: ShieldCheck, title: 'Alert Update Keamanan', body: 'Setiap server dicek untuk update keamanan apt yang tertunda; tampilan fleet menunjukkan jumlahnya dan alert muncul saat ada patch menunggu.' },
  ];

  const items = lang === 'id' ? itemsId : itemsEn;

  return (
    <section id="features" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <Eyebrow>{lang === 'id' ? 'Fitur' : 'Features'}</Eyebrow>
      <H2>{lang === 'id' ? 'Alat operasional harian server, dalam satu tempat.' : 'Day-to-day server tools, in one place.'}</H2>
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ icon: Icon, title, body }, i) => (
          <article key={title} className="metal reveal rounded-2xl p-5" style={v(i % 3)}>
            <Icon className="h-5 w-5" style={{ color: 'var(--anatomy-strong)' }} aria-hidden />
            <h3 className="mt-3.5 font-semibold" style={{ color: 'var(--anatomy-strong)' }}>{title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed">{body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function AI({ lang }: { lang: Lang }) {
  const bullets = lang === 'id'
    ? [
      ['Minta izin sebelum mengubah server', 'Perintah read-only berjalan otomatis; perintah restart, edit, atau hapus selalu menunggu klik persetujuan Anda.'],
      ['Bawa akun atau API key sendiri', 'Mendukung 8 provider OAuth dan 19 provider API-key dengan rotasi otomatis saat terkena rate-limit 429.'],
      ['Gateway lokal untuk coding tool di VPS', 'Arahkan Claude Code, Codex, OpenCode, atau Cursor di VPS Anda ke satu endpoint AI Gateway lokal milik 7Server.'],
      ['Custom SKILL.md & /compact', 'Tambahkan catatan playbook SKILL.md sendiri dan ringkas sesi panjang dengan /compact agar lebih hemat token.'],
    ]
    : [
      ['Asks before changing anything', 'Read-only checks run automatically; restarts, edits, and deletes always wait for your approval.'],
      ['Bring your own accounts or API keys', 'Supports 8 OAuth providers and 19 API-key providers, with automatic fallback when an account hits a 429 rate limit.'],
      ['Local gateway for server coding tools', 'Point Claude Code, Codex, OpenCode, or Cursor running on your VPS to your own 7Server AI Gateway endpoint.'],
      ['Custom SKILL.md & /compact', 'Add your own SKILL.md playbooks and condense long sessions with /compact to keep context small.'],
    ];

  const oauthProviders = ['Claude Pro/Max', 'ChatGPT / Codex', 'GitHub Copilot', 'Gemini CLI', 'Kimi Code', 'Kilo Code', 'Muse (Koda)', 'Nous Portal'];
  const apiKeyProviders = ['OpenAI', 'Anthropic', 'Google Gemini', 'OpenRouter', 'GLM (Z.AI)', 'MiniMax', 'DeepSeek', 'Groq', 'Mistral', 'xAI (Grok)', 'Together AI', 'Fireworks', 'Cerebras', 'Cohere', 'NVIDIA NIM', 'Nebius', 'SiliconFlow', 'Hyperbolic', 'DeepInfra'];

  return (
    <section id="ai" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="grid gap-12 lg:grid-cols-2 lg:items-start">
        <div>
          <Eyebrow>{lang === 'id' ? 'Asisten AI & Gateway' : 'AI Assistant & Gateway'}</Eyebrow>
          <H2>{lang === 'id' ? 'Debug dan jalankan perintah dengan izin Anda.' : 'Debug and run commands with your approval.'}</H2>
          <Lead>
            {lang === 'id'
              ? 'Asisten AI opsional yang memeriksa log dan metrik server lebih dulu, lalu menunggu klik Anda sebelum menjalankan perubahan. Gunakan akun atau API key Anda sendiri.'
              : 'An optional AI assistant that checks logs and metrics first, then waits for your click before making changes. Runs with your own accounts or API keys.'}
          </Lead>
          <ul className="mt-8 space-y-4 text-[15px]">
            {bullets.map(([t, b], i) => (
              <li key={t} className="reveal flex gap-3" style={v(i)}>
                <Check className="mt-1 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden />
                <span><strong className="font-semibold" style={{ color: 'var(--anatomy-strong)' }}>{t}.</strong> {b}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-4">
          <figure className="metal reveal rounded-2xl p-5 font-mono text-[12.5px] leading-relaxed" style={v(2)}>
            <figcaption className="sr-only">Example copilot session</figcaption>
            <p style={{ color: 'var(--anatomy-muted)' }}>you · vps-2</p>
            <p className="mt-1" style={{ color: 'var(--anatomy-strong)' }}>why is the api slow?</p>
            <div className="well mt-4 rounded-lg p-3">
              <p style={{ color: 'var(--anatomy-muted)' }}>read-only · ran automatically</p>
              <p style={{ color: 'var(--anatomy-strong)' }}>docker stats --no-stream</p>
              <p className="mt-1" style={{ color: 'var(--anatomy-muted)' }}>web-api  98% mem · restarted 14×</p>
            </div>
            <p className="mt-4">
              The <span style={{ color: 'var(--anatomy-strong)' }}>web-api</span> container is hitting its memory limit and being killed (exit 137).
              Raising the limit to 1 GB should stop the restart loop.
            </p>
            <div className="well mt-4 rounded-lg p-3">
              <p style={{ color: 'var(--anatomy-muted)' }}>changes the server · needs your approval</p>
              <p style={{ color: 'var(--anatomy-strong)' }}>docker update --memory 1g web-api</p>
              <div className="mt-3 flex gap-2 font-sans text-xs" aria-hidden>
                <span className="metal rounded-md px-2.5 py-1">Skip</span>
                <span className="btn-silver rounded-md px-2.5 py-1 font-semibold">Run</span>
              </div>
            </div>
          </figure>

          <div className="metal reveal rounded-2xl p-4" style={v(3)}>
            <div className="text-[11px] font-mono uppercase tracking-wider" style={{ color: 'var(--anatomy-muted)' }}>
              {lang === 'id' ? '8 Provider Langganan OAuth (Multi-Account)' : '8 OAuth Subscription Providers (Multi-Account)'}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {oauthProviders.map((p) => (
                <span key={p} className="well inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px]" style={{ color: 'var(--anatomy-strong)' }}>
                  <ProviderBrandIcon name={p} className="w-3.5 h-3.5" /> {p}
                </span>
              ))}
            </div>
            <div className="mt-3 text-[11px] font-mono uppercase tracking-wider" style={{ color: 'var(--anatomy-muted)' }}>
              {lang === 'id' ? '19 Provider API-Key & OpenAI-Compatible' : '19 API-Key & OpenAI-Compatible Providers'}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {apiKeyProviders.map((p) => (
                <span key={p} className="well inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[10.5px]" style={{ color: 'var(--anatomy-muted)' }}>
                  <ProviderBrandIcon name={p} className="w-3 h-3" /> {p}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Security({ lang }: { lang: Lang }) {
  const items: { icon: typeof Lock; title: string; body: string }[] = lang === 'id'
    ? [
      { icon: Lock, title: 'Terenkripsi Penuh (At-Rest)', body: 'Seluruh data tersimpan dalam satu file SQLite lokal. Kredensial SSH, token Git/AI, dan webhook dienkripsi dengan AES-256-GCM menggunakan file kunci terpisah di mesin Anda.' },
      { icon: ShieldCheck, title: '2FA (TOTP), RBAC & Audit Log', body: 'Setiap akun mendukung 2FA TOTP, peran Admin/Operator/Viewer per VPS, sesi cookie HttpOnly, proteksi CSRF, rate-limit login progresif, pencabutan sesi instan, dan Audit Log lengkap.' },
      { icon: EyeOff, title: 'Mode Privasi Demo & Screencast', body: 'Sembunyikan seluruh IP server, domain, path file, dan port secara instan dengan satu tombol privasi di TopBar. Aman digunakan saat rekaman video, webinar, atau livestreaming.' },
      { icon: Sparkles, title: 'Gateway Terisolasi Jaringan Privat', body: 'AI Gateway hanya merespons localhost, jaringan privat, dan IP VPS yang telah Anda daftarkan di 7Server. Akses luar lainnya otomatis ditolak (403).' },
    ]
    : [
      { icon: Lock, title: 'Encrypted at rest', body: 'Everything lives in one SQLite file. SSH credentials, AI tokens and webhooks inside it are encrypted with AES-256-GCM, with the key kept in a separate file on your machine.' },
      { icon: ShieldCheck, title: '2FA (TOTP), RBAC & Hardening', body: 'Per-user Admin, Operator, or Viewer roles scoped by server, with TOTP 2FA, HttpOnly cookie sessions, CSRF & rate-limit protection, instant session revocation, and full audit trails.' },
      { icon: EyeOff, title: 'Privacy Mode for Screencasts', body: 'Instantly blur all server IPs, domain names, application paths, local ports, and tokens with one click in the top bar. Built for live demos, streaming, and video recording.' },
      { icon: Sparkles, title: 'Gateway stays inside', body: 'The AI gateway only answers this machine, private networks and the servers you registered. Everyone else gets 403.' },
    ];

  return (
    <section id="security" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <Eyebrow>{lang === 'id' ? 'Keamanan & Privasi' : 'Security'}</Eyebrow>
      <H2>{lang === 'id' ? 'Kunci rahasia Anda tetap berada di perangkat Anda sendiri.' : 'Your keys stay on your hardware.'}</H2>
      <Lead>
        {lang === 'id'
          ? '7Server sepenuhnya self-hosted. Tidak ada akun cloud yang perlu dibuat dan tidak ada server perantara di antara Anda dan VPS Anda.'
          : '7Server is self-hosted. There is no account to create and no cloud service between you and your servers.'}
      </Lead>
      <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map(({ icon: Icon, title, body }, i) => (
          <article key={title} className="metal reveal rounded-2xl p-6" style={v(i)}>
            <Icon className="h-5 w-5" style={{ color: 'var(--accent)' }} aria-hidden />
            <h3 className="mt-4 font-semibold" style={{ color: 'var(--anatomy-strong)' }}>{title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed">{body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

const INSTALL = {
  script: { label: 'Linux VPS', note: 'One-line Ubuntu/Debian VPS installer with automatic systemd service setup.', steps: [['Install & start', 'curl -fsSL https://raw.githubusercontent.com/nannndev/7server/main/install.sh | sudo bash']] as [string, string][] },
  windows: { label: 'Windows', note: 'One-line PowerShell installer (no Docker needed, Node 22+).', steps: [['Install & start', 'irm https://raw.githubusercontent.com/nannndev/7server/main/install.ps1 | iex']] as [string, string][] },
  brew: { label: 'macOS', note: 'macOS & Linuxbrew formula via nannndev/homebrew-tap.', steps: [['Tap & install', 'brew tap nannndev/tap && brew install sevenserver'], ['Run', '7server']] as [string, string][] },
  docker: { label: 'Docker', note: 'Best for a containerized VPS or Homelab. Opens on http://localhost:5001, only on the machine itself. Data lives in the sevenserver_data volume.', steps: [['Get the compose file', `git clone ${REPO}.git && cd 7server`], ['Create the settings file', 'cp .env.docker.example .env'], ['Start', 'docker compose up -d']] as [string, string][] },
  source: { label: 'From source', note: 'For development: UI on :3000, API on :5001.', steps: [['Clone', `git clone ${REPO}.git && cd 7server`], ['Install', '(cd server && npm install) && (cd client && npm install)'], ['Run', 'npm run dev']] as [string, string][] }
};

function GetStarted({ lang }: { lang: Lang }) {
  const [tab, setTab] = useState<keyof typeof INSTALL>('script');
  const { stars } = useProjectStats();
  const cur = INSTALL[tab];
  return (
    <section id="start" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="metal rounded-3xl p-6 sm:p-10">
        <Eyebrow>{lang === 'id' ? 'Mulai Cepat' : 'Get started'}</Eyebrow>
        <H2>{lang === 'id' ? 'Siap berjalan dalam hitungan menit.' : 'Running in a few minutes.'}</H2>
        <Lead>
          {lang === 'id'
            ? 'Pilih metode instalasi yang Anda sukai. Anda hanya membutuhkan akses SSH ke minimal satu server.'
            : 'Pick how you want to run it. You need SSH access to at least one server.'}
        </Lead>
        <div className="reveal mt-8 inline-flex rounded-xl border p-1" role="tablist" aria-label="Install method" style={{ borderColor: 'var(--line)', ...v(3) }}>
          {(Object.keys(INSTALL) as (keyof typeof INSTALL)[]).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} type="button"
              className={`rounded-lg px-4 py-1.5 text-sm transition-colors ${tab === k ? 'btn-silver font-semibold' : 'hover:text-[var(--anatomy-strong)]'}`}>
              {INSTALL[k].label}
            </button>
          ))}
        </div>
        <div className="mt-5 grid gap-4" role="tabpanel">
          {cur.steps.map(([label, cmd], i) => (
            <div key={tab + label}>
              <p className="mb-1.5 text-sm" style={{ color: 'var(--anatomy-strong)' }}>
                <span className="mr-2 font-mono text-xs" style={{ color: 'var(--accent)' }}>{`0${i + 1}`}</span>{label}
              </p>
              <CopyLine text={cmd} label={label} />
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm">{cur.note}</p>
        <p className="mt-4 text-sm leading-relaxed">
          {lang === 'id' ? (
            <>
              Pada kunjungan pertama, Anda langsung membuat akun Admin di browser. Jika diakses dari mesin lain, sistem akan meminta 6 digit kode setup yang tercetak di terminal. Pastikan selalu mem-backup <code style={{ color: 'var(--anatomy-strong)' }}>7server.db</code> dan <code style={{ color: 'var(--anatomy-strong)' }}>secret.key</code> secara bersamaan.
            </>
          ) : (
            <>
              On the first visit you create the admin account in the browser. From another machine it also asks for the 6-digit setup code printed in the terminal. Back up <code style={{ color: 'var(--anatomy-strong)' }}>7server.db</code> and <code style={{ color: 'var(--anatomy-strong)' }}>secret.key</code> together.
            </>
          )}
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <a href={REPO} target="_blank" rel="noopener noreferrer" className="btn-silver inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold">
            <GithubIcon className="h-4 w-4" /> View on GitHub
            {stars !== null && stars > 0 && (
              <span className="rounded-full bg-black/20 px-2 py-0.5 text-xs font-mono">
                ★ {stars}
              </span>
            )}
          </a>
          <a href={DISCORD} target="_blank" rel="noopener noreferrer" className="metal inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition-colors hover:border-[#5865F2] hover:text-[#5865F2]" style={{ color: 'var(--anatomy-strong)' }}>
            <DiscordIcon className="h-4 w-4 text-[#5865F2]" /> Join Discord Community
          </a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t" style={{ borderColor: 'var(--line)' }}>
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span className="inline-flex items-center gap-2.5"><Logo size={22} /> 7Server · self-hosted server management</span>
        <nav className="flex gap-5" aria-label="More">
          <a href="#/changelog" className="transition-colors hover:text-[var(--anatomy-strong)]">Changelog</a>
          <a href="#/contributors" className="transition-colors hover:text-[var(--anatomy-strong)]">Contributors</a>
          <a href="#/support" className="transition-colors hover:text-[var(--anatomy-strong)]">Support</a>
          <a href="#/privacy" className="transition-colors hover:text-[var(--anatomy-strong)]">Privacy</a>
          <a href={DISCORD} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 transition-colors hover:text-[#5865F2]"><DiscordIcon className="h-3.5 w-3.5" /> Discord</a>
          <a href="https://saweria.co/nannndev" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[var(--anatomy-strong)]">Saweria</a>
          <a href="https://buymeacoffee.com/ekaprasety8" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[var(--anatomy-strong)]">Buy Me a Coffee</a>
        </nav>
        <a href={REPO} className="inline-flex items-center gap-2 transition-colors hover:text-[var(--anatomy-strong)]"><GithubIcon className="h-4 w-4" /> nannndev/7server</a>
      </div>
    </footer>
  );
}

/** Tiny hash router: #/contributors, #/support, and #/privacy are pages; anything else is the home page and its #section anchors. */
function useRoute() {
  const read = () => (location.hash.startsWith('#/') ? location.hash.slice(2).split(/[?#]/)[0] : '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      const r = read();
      setRoute(r);
      if (r) window.scrollTo(0, 0);
      else if (location.hash.length > 1) requestAnimationFrame(() => document.querySelector(location.hash)?.scrollIntoView());
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

export default function App() {
  const route = useRoute();
  const { lang, toggleLang } = useLang();
  const [lightbox, setLightbox] = useState<{ src: string; title: string; route?: string } | null>(null);
  useReveal(route, lang);

  return (
    <>
      <Nav lang={lang} toggleLang={toggleLang} />
      <main key={route}>
        {route === 'changelog' ? <ChangelogPage /> : route === 'contributors' ? <ContributorsPage /> : route === 'support' ? <SupportPage /> : route === 'privacy' ? <PrivacyPage /> : (
          <>
            <Hero lang={lang} onZoom={setLightbox} />
            <HowItWorks lang={lang} onZoom={setLightbox} />
            <Features lang={lang} />
            <AI lang={lang} />
            <Security lang={lang} />
            <GetStarted lang={lang} />
          </>
        )}
      </main>
      <Footer />
      <Lightbox
        item={lightbox}
        onClose={() => setLightbox(null)}
        closeLabel={COPY[lang].showcase.closeHint}
      />
      <Analytics />
    </>
  );
}
