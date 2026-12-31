import { defineComponent, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import { ScrollArea, Sidebar, SidebarCollapseToggle, SidebarItem, SidebarSection, Tooltip, useColorScheme } from 'frappe-ui';
import { useDb } from '../domain/store';
import { pendingTasks } from '../domain/services/tasks';
import { visibleNav } from './nav';
import { useRole } from './shared';
import { NAV_HELP, waitingLabel } from './help';
import logo from '../assets/ys-spices-logo.webp';
import logoWhite from '../assets/ys-spices-logo-white.webp';

/** A nav entry is current when the path is it or below it (Dashboard only matches exactly). */
const isCurrent = (path: string, current: string) => (path === '/' ? current === '/' : current === path || current.startsWith(path + '/'));

/** The menu: the logo, then the modules, each with a count of work waiting for this role. */
export const AppSidebar = defineComponent(() => {
  const saved = localStorage.getItem('ys-nav');
  // Unset means automatic: open on a computer, an icon rail on a phone.
  const isCollapsed = shallowRef<boolean | null>(saved && innerWidth >= 640 ? saved === 'collapsed' : null);
  const { resolvedColorScheme } = useColorScheme();
  const route = useRoute();
  return () => {
    const db = useDb();
    const role = useRole();
    const tasks = pendingTasks(db);
    const waiting = (path: string) => tasks.filter((t) => t.module === path && t.roles.includes(role)).length;
    const isDark = resolvedColorScheme.value === 'dark';
    const item = (path: string, label: string, icon: string, count: number) => (
      <Tooltip key={path} text={count ? `${NAV_HELP[path]} ${waitingLabel(count)}.` : NAV_HELP[path]} side="right">
        <SidebarItem label={label} icon={icon} route={path} active={isCurrent(path, route.path)} class={isCurrent(path, route.path) ? 'font-medium [&_[class*=lucide-]]:text-ink-blue-link' : 'text-ink-gray-8'} aria-label={count ? `${label}, ${count} waiting` : undefined}>
          {{ suffix: () => (count ? <span class="me-2 grid h-4 min-w-4 place-content-center rounded-9 bg-surface-red-2 px-1 text-2xs font-medium text-ink-red-7">{count}</span> : null) }}
        </SidebarItem>
      </Tooltip>
    );
    return (
      <Sidebar
        collapsed={isCollapsed.value}
        onUpdate:collapsed={(v: unknown) => {
          isCollapsed.value = v as boolean | null;
          localStorage.setItem('ys-nav', v ? 'collapsed' : 'open');
        }}
        class="group border-r border-outline-gray-2">
        <a href="#/" aria-label="YS Spices dashboard" class="flex h-12 shrink-0 items-center px-4 group-data-[state=collapsed]:justify-center group-data-[state=collapsed]:px-0">
          {/* Collapsed, the picture is a little wider than the 48 px rail: only its blank margins run over. */}
          <img src={isDark ? logoWhite : logo} alt="" width={96} height={37} class="h-auto w-24 max-w-none group-data-[state=collapsed]:w-13" />
        </a>
        <ScrollArea class="min-h-0 flex-1">
          <div class="flex flex-col px-2 pb-2 pt-0.5">
          {visibleNav(db, role).map(([section, entries], i) => (
            // Overview holds only the Dashboard, so it needs no label.
            <SidebarSection key={section} label={i ? section : undefined} class={i ? '' : '!mt-0.5'}>
              {entries.map(([path, label, icon]) => item(path, label, icon, waiting(path)))}
            </SidebarSection>
          ))}
          </div>
        </ScrollArea>
        <div class="flex flex-col gap-2 border-t border-outline-gray-2 p-2">
          <span class="truncate px-2 pt-1 text-xs text-ink-gray-5 group-data-[state=collapsed]:hidden">{db.company.warehouse}</span>
          <SidebarCollapseToggle />
        </div>
      </Sidebar>
    );
  };
});
