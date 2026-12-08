import type { Db, Notification, Role } from '../types';

/** A role's inbox, newest first. The Owner can act on everything, so sees every hand-off. */
export const inbox = (db: Db, role: Role): Notification[] =>
  db.notifications.filter((n) => role === 'owner' || n.toRoles.includes(role)).reverse();

export const isUnread = (n: Notification, role: Role) => !n.readBy.includes(role);

export const unreadCount = (db: Db, role: Role) => inbox(db, role).filter((n) => isUnread(n, role)).length;

/** Reading is not a business action, so any role (Auditor included) may mark its own inbox read. */
export function markRead(db: Db, role: Role, ids: string[]) {
  db.notifications.filter((n) => ids.includes(n.id) && isUnread(n, role)).forEach((n) => n.readBy.push(role));
}
