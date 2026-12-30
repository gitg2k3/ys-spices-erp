import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronsRight, RotateCcw } from 'lucide-react';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { visibleNav } from './nav';
import { useDb } from '../domain/store';
import { useRole } from './shared';
import { NAV_HELP, ACTION_HELP, waitingLabel } from './help';
import logo from '../assets/ys-spices-logo.webp';
import logoWhite from '../assets/ys-spices-logo-white.webp';

/** A nav entry is current when the path is it or below it (Dashboard only matches exactly). */
const isCurrent = (path: string, current: string) => (path === '/' ? current === '/' : current === path || current.startsWith(path + '/'));

/** Collapsible sidebar in the style of the shadcn dashboard demo, wired to the ERP modules. */
const PHONE = matchMedia('(max-width: 767px)');
const subscribePhone = (cb: () => void) => {
  PHONE.addEventListener('change', cb);
  return () => PHONE.removeEventListener('change', cb);
};

export function AppSidebar({ waiting, isDark, warehouse, onReset }: { waiting: (path: string) => number; isDark: boolean; warehouse: string; onReset: () => void }) {
  const [isExpanded, setOpen] = useState(() => localStorage.getItem('ys-nav') !== 'collapsed');
  // Phones always get the icon rail, with no Hide button.
  const isPhone = useSyncExternalStore(subscribePhone, () => PHONE.matches);
  const open = isExpanded && !isPhone;
  const toggle = () => {
    localStorage.setItem('ys-nav', open ? 'collapsed' : 'open');
    setOpen(!open);
  };
  const { pathname } = useLocation();
  const nav = visibleNav(useDb(), useRole());
  return (
    <nav
      aria-label="Main"
      className={`flex h-full shrink-0 flex-col bg-ys-surface p-2 transition-[width] duration-300 ease-in-out motion-reduce:transition-none border-r border-ys-border ${open ? 'w-64' : 'w-16'}`}>
      {/* Title: wordmark and godown when open, a YS tile when collapsed. */}
      <a href="#/" aria-label="YS Spices dashboard" className="mb-4 flex items-center gap-3 rounded-ys-el border-b border-ys-border p-2 pb-4 hover:bg-ys-hover">
        {open ? (
          <span className="flex min-w-0 flex-col gap-1">
            <img src={isDark ? logoWhite : logo} alt="YS Spices" width={130} height={50} className="h-auto w-[130px]" />
            <span className="truncate text-xs text-ys-text-2">{warehouse}</span>
          </span>
        ) : (
          <span className="grid size-10 shrink-0 place-content-center rounded-ys-el bg-ys-accent text-sm font-bold text-ys-on-accent shadow-ys">YS</span>
        )}
      </a>

      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-width:none]">
        {nav.map(([section, entries], i) => (
          <li key={section} className="flex flex-col gap-0.5">
            {/* Overview holds only the Dashboard, so it needs no label. */}
            {i === 0 ? null : open ? (
              <span className="px-3 pt-2 pb-0.5 text-xs font-medium tracking-wide text-ys-text-2 uppercase">{section}</span>
            ) : (
              <span role="separator" className="mx-3 my-1.5 border-t border-ys-border" />
            )}
            <ul className="flex flex-col gap-0.5">
              {entries.map(([path, label, Icon]) => {
                const count = waiting(path);
                const tip = count ? `${NAV_HELP[path]} ${waitingLabel(count)}.` : NAV_HELP[path];
                return (
                  <li key={path}>
                    <Tooltip content={open ? tip : `${label}: ${tip}`} placement="end" hasHoverIndication={false}>
                      <Option href={`#${path}`} label={label} isSelected={isCurrent(path, pathname)} open={open} count={count} icon={<Icon className="size-4" aria-hidden />} />
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      {/* Footer: Hide/Show and Reset share one row when open, and stack in the icon rail. */}
      <div className={`mt-2 flex gap-1 border-t border-ys-border pt-2 ${open ? 'flex-row' : 'flex-col'}`}>
        {!isPhone && <button type="button" onClick={toggle} aria-expanded={open} className="flex h-9 flex-1 cursor-pointer items-center rounded-ys-el text-ys-text-2 transition-colors hover:bg-ys-hover hover:text-ys-text">
          <span className="grid h-full w-12 shrink-0 place-content-center">
            <ChevronsRight className={`size-4 transition-transform duration-300 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden />
          </span>
          {open ? <span className="text-sm font-medium">Hide</span> : <span className="sr-only">Show menu</span>}
        </button>}
        <Tooltip content={ACTION_HELP['Reset demo data']} placement="end" hasHoverIndication={false}>
          <button type="button" onClick={onReset} aria-label="Reset demo data" className="grid h-9 w-12 shrink-0 cursor-pointer place-content-center rounded-ys-el text-ys-text-2 transition-colors hover:bg-ys-hover hover:text-ys-text">
            <RotateCcw className="size-4" aria-hidden />
          </button>
        </Tooltip>
      </div>
    </nav>
  );
}

function Option({ href, label, icon, isSelected, open, count }: { href: string; label: string; icon: ReactNode; isSelected: boolean; open: boolean; count: number }) {
  return (
    <a
      href={href}
      aria-current={isSelected ? 'page' : undefined}
      className={`relative flex h-8 w-full items-center rounded-ys-el transition-colors duration-200 ${
        isSelected ? 'border-l-2 border-ys-accent bg-ys-accent/10 font-semibold text-ys-accent-text' : 'text-ys-text-2 hover:bg-ys-hover hover:text-ys-text'
      }`}>
      <span className="grid h-full w-12 shrink-0 place-content-center">{icon}</span>
      {open ? <span className="truncate text-sm font-medium">{label}</span> : <span className="sr-only">{label}</span>}
      {count > 0 &&
        (open ? (
          <span className="absolute right-3 flex h-5 min-w-5 items-center justify-center rounded-full bg-ys-accent px-1 text-xs font-medium text-ys-on-accent">{count}</span>
        ) : (
          // Collapsed: the count shrinks to a dot on the icon.
          <span className="absolute top-2 left-8 size-2 rounded-full bg-ys-accent"><span className="sr-only">{count} waiting</span></span>
        ))}
    </a>
  );
}
