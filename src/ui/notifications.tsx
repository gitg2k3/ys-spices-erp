import { defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useDb } from '../domain/store';
import { localDate } from '../domain/core';
import { timeOf } from '../domain/services/hr';
import { roleLabel } from '../domain/permissions';
import { inbox, isUnread, markRead } from '../domain/services/notifications';
import { Button, EmptyState, ItemList, ItemRow, OnCard, Page, roleNames, useAction, useMe, useRole } from './shared';

/** #/notifications: the current role's hand-offs and the messages to this person; clicking one marks it read and opens its document. */
export const NotificationsPage = defineComponent(() => {
  const router = useRouter();
  const { run, alert } = useAction();
  return () => {
    const db = useDb();
    const role = useRole();
    const items = inbox(db, role, useMe()?.id);
    const unread = items.filter((n) => isUnread(n, role));
    return (
      <Page
        title="Notifications"
        subtitle={role === 'owner' ? 'Every hand-off in the business' : `Hand-offs waiting for ${roleLabel(db, role)}`}
        actions={unread.length > 0 && <Button label="Mark all read" tooltip="Clear the unread count for this role." onClick={() => run((d, r) => markRead(d, r, unread.map((n) => n.id)))} />}>
        {alert()}
        <OnCard padding="px-3 py-1">
          {items.length === 0 ? (
            <EmptyState title="Nothing waiting for you" description="When a step before yours is done, it shows up here." />
          ) : (
            <ItemList>
              {items.map((n) => (
                <ItemRow
                  key={n.id}
                  label={n.message}
                  description={`From ${roleLabel(db, n.fromRole)} to ${n.toEmployeeId ? 'you' : roleNames(db, n.toRoles)} · ${localDate(n.at)} ${timeOf(n.at)}`}
                  startContent={<span class={['size-2 shrink-0 rounded-9', isUnread(n, role) ? 'bg-surface-blue-6' : 'bg-surface-gray-4']} role="img" aria-label={isUnread(n, role) ? 'Unread' : 'Read'} />}
                  onClick={() => {
                    run((d, r) => markRead(d, r, [n.id]));
                    router.push(n.link);
                  }}
                />
              ))}
            </ItemList>
          )}
        </OnCard>
      </Page>
    );
  };
});
