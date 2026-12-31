import { shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import { Alert, toast } from 'frappe-ui';
import type { Db, Notification, Role } from '../../domain/types';
import { transact, useDb } from '../../domain/store';
import { can, roleLabel, type Action } from '../../domain/permissions';

const signedInId = shallowRef(localStorage.getItem('ys-field') ?? '');
// Signing in or out in one tab counts in the others (key is null when everything was cleared).
window.addEventListener('storage', (e) => {
  if (e.key === 'ys-field' || e.key === null) signedInId.value = localStorage.getItem('ys-field') ?? '';
});
const signedIn = (db: Db) => db.employees.find((e) => e.id === signedInId.value && e.active && e.role);

/** The employee signed in on this device, while they are on the staff and have a role. Read it while rendering, like the role. */
export const useMe = () => signedIn(useDb());
/** The signed-in employee's role. Nobody signed in counts as the Auditor, who can change nothing. */
export const useRole = (): Role => useMe()?.role ?? 'auditor';
/** Signs an employee in; '' signs them out. */
export function signIn(id: string) {
  if (id) localStorage.setItem('ys-field', id);
  else localStorage.removeItem('ys-field');
  signedInId.value = id;
}
export const useCan = (action: Action) => can(useDb(), useRole(), action);
export const roleNames = (db: Db, roles: Role[]) => roles.map((r) => roleLabel(db, r)).join(' / ');

/**
 * Runs a service in a transaction as the employee signed in on this device and their role ('' and Auditor when none); a thrown error is kept for display and nothing is saved.
 * Hand-offs the action created are shown as a toast saying who is next.
 */
export function useAction() {
  const router = useRouter();
  const error = shallowRef('');
  function run<T>(fn: (db: Db, role: Role, me: string) => T): T | undefined {
    try {
      let handoffs: Notification[] = [];
      let names = (_: Role[]) => '';
      let nameOf = (_: string) => '';
      let canOpen = false; // field staff can't open ERP pages
      const r = transact((d) => {
        const before = d.notifications.length;
        const logged = d.audit.length;
        const person = signedIn(d);
        const me = person?.id ?? '';
        canOpen = !!person && !person.isField;
        const out = fn(d, person?.role ?? 'auditor', me);
        if (me) for (const a of d.audit.slice(logged)) a.by = me;
        handoffs = d.notifications.slice(before);
        names = (roles) => roleNames(d, roles);
        nameOf = (id) => d.employees.find((e) => e.id === id)?.name ?? '';
        return out;
      });
      handoffs.forEach((n) =>
        n.toEmployeeId
          ? toast(`${nameOf(n.toEmployeeId)} is notified`, { id: n.id })
          : toast(`Next: ${names(n.toRoles)} (notified). ${n.message}`, { id: n.id, duration: 8000, ...(canOpen && { action: { label: 'Open', onClick: () => router.push(n.link) } }) }),
      );
      error.value = '';
      return r;
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
      return undefined;
    }
  }
  const alert = () => (error.value ? <div role="alert"><Alert theme="red" title={error.value} dismissible onDismiss={() => (error.value = '')} /></div> : null);
  return { run, alert };
}
