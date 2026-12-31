import { defineComponent } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { Dropdown, Tooltip, dialog, useColorScheme } from 'frappe-ui';
import { resetDemo, useDb } from '../../domain/store';
import { roleLabel } from '../../domain/permissions';
import { inbox, isUnread } from '../../domain/services/notifications';
import { ACTION_HELP, NAV_HELP } from '../help';
import { signIn, useMe, useRole } from './state';

const askReset = () =>
  dialog.confirm({
    title: 'Reset demo data?',
    message: 'Every document you entered is replaced with fresh demo data. This cannot be undone.',
    confirmLabel: 'Reset',
    theme: 'red',
    onConfirm: ({ close }) => {
      resetDemo();
      close();
    },
  });

/** Top right of every page: notifications, and who is signed in, with sign out and the display options. */
export const TopControls = defineComponent(() => {
  const { resolvedColorScheme, setColorScheme } = useColorScheme();
  const router = useRouter();
  return () => {
    const me = useMe();
    const db = useDb();
    const role = useRole();
    const unread = inbox(db, role, me?.id).filter((n) => isUnread(n, role)).length;
    const isDark = resolvedColorScheme.value === 'dark';
    return (
      <div class="flex shrink-0 items-center gap-1 sm:border-l sm:border-outline-gray-2 sm:pl-3">
        <Tooltip text={NAV_HELP['/notifications']} side="bottom">
          <RouterLink
            to="/notifications"
            aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
            class="relative grid size-7 place-content-center rounded-4 text-ink-gray-7 hover:bg-surface-gray-3 focus-visible:ring-2 focus-visible:ring-outline-gray-3">
            <span class="lucide-bell size-4" aria-hidden="true" />
            {unread > 0 && <span class="absolute -right-1 -top-1 grid h-4 min-w-4 place-content-center rounded-9 bg-surface-red-2 px-1 text-2xs font-medium text-ink-red-7">{unread}</span>}
          </RouterLink>
        </Tooltip>
        <Dropdown
          align="end"
          options={[
            {
              group: 'Signed in',
              // The next person starts on the dashboard, not on a page their role may not have.
              options: [{ label: 'Sign out', icon: 'lucide-log-out', onClick: () => { signIn(''); void router.push('/'); } }],
            },
            {
              group: 'App',
              options: [
                { label: isDark ? 'Switch to light mode' : 'Switch to dark mode', icon: isDark ? 'lucide-sun' : 'lucide-moon', onClick: () => setColorScheme(isDark ? 'light' : 'dark') },
                ...(role === 'owner' ? [{ label: 'Reset demo data', description: ACTION_HELP['Reset demo data'], icon: 'lucide-rotate-ccw', theme: 'red' as const, onClick: askReset }] : []),
              ],
            },
          ]}>
          {{
            default: () => (
              <button
                type="button"
                aria-label={`Signed in as ${me?.name}, ${roleLabel(db, role)}`}
                class="flex h-7 items-center gap-2 rounded-4 px-2 text-base [--menu-max-width:calc(100vw-1rem)] text-ink-gray-8 hover:bg-surface-gray-3 focus-visible:ring-2 focus-visible:ring-outline-gray-3">
                <span class="lucide-circle-user size-4 text-ink-gray-7" aria-hidden="true" />
                <span class="hidden whitespace-nowrap sm:inline">{[me?.name, roleLabel(db, role)].filter(Boolean).join(' · ')}</span>
                <span class="lucide-chevron-down size-4 text-ink-gray-6" aria-hidden="true" />
              </button>
            ),
          }}
        </Dropdown>
      </div>
    );
  };
});
