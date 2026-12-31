import type { Db, Notification, Role } from '../types';

/** A role's inbox and the messages to the employee `me`, newest first. The Owner can act on everything, so sees every hand-off, but not others' own messages. */
export const inbox = (db: Db, role: Role, me = ''): Notification[] =>
  db.notifications.filter((n) => (n.toEmployeeId ? n.toEmployeeId === me : role === 'owner' || n.toRoles.includes(role))).reverse();

export const isUnread = (n: Notification, role: Role) => !n.readBy.includes(role);

export const unreadCount = (db: Db, role: Role, me = '') => inbox(db, role, me).filter((n) => isUnread(n, role)).length;

/** Reading is not a business action, so any role (Auditor included) may mark its own inbox read. */
export function markRead(db: Db, role: Role, ids: string[]) {
  db.notifications.filter((n) => ids.includes(n.id) && isUnread(n, role)).forEach((n) => n.readBy.push(role));
}
