import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Icon } from '@astryxdesign/core/Icon';
import { Item } from '@astryxdesign/core/Item';
import { List } from '@astryxdesign/core/List';
import { Popover } from '@astryxdesign/core/Popover';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { VStack } from '@astryxdesign/core/VStack';
import { Bell } from 'lucide-react';
import { useDb } from '../domain/store';
import { roleLabel } from '../domain/permissions';
import { inbox, isUnread, markRead } from '../domain/services/notifications';
import { OnCard, Page, roleNames, useAction, useRole } from './shared';
import { NAV_HELP } from './help';

/** The current role's hand-offs; clicking one marks it read and opens its document. */
function NotificationList({ limit, onOpen }: { limit?: number; onOpen?: () => void }) {
  const db = useDb();
  const role = useRole();
  const { run, alert } = useAction();
  const nav = useNavigate();
  const items = inbox(db, role).slice(0, limit);
  if (items.length === 0) return <EmptyState title="Nothing waiting for you" description="When a step before yours is done, it shows up here." isCompact />;
  return (
    <>
      {alert}
      <List hasDividers>
        {items.map((n) => (
          <Item
            key={n.id}
            label={n.message}
            labelLines={3}
            descriptionLines={2}
            description={`From ${roleLabel(db, n.fromRole)} to ${roleNames(db, n.toRoles)} · ${n.at.slice(0, 16).replace('T', ' ')}`}
            startContent={<StatusDot variant={isUnread(n, role) ? 'error' : 'neutral'} label={isUnread(n, role) ? 'Unread' : 'Read'} />}
            onClick={() => {
              run((d, r) => markRead(d, r, [n.id]));
              onOpen?.();
              nav(n.link);
            }}
          />
        ))}
      </List>
    </>
  );
}

function useMarkAllRead() {
  const db = useDb();
  const role = useRole();
  const { run } = useAction();
  const unread = inbox(db, role).filter((n) => isUnread(n, role));
  return { count: unread.length, markAll: () => run((d, r) => markRead(d, r, unread.map((n) => n.id))) };
}

/** Bell in the top bar: unread count, and a dropdown of the latest hand-offs. */
export function NotificationsMenu() {
  const [isOpen, setOpen] = useState(false);
  const { count, markAll } = useMarkAllRead();
  return (
    <Popover
      isOpen={isOpen}
      onOpenChange={setOpen}
      placement="below"
      alignment="end"
      width={420}
      label="Notifications"
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Heading level={3}>Notifications</Heading>
            {count > 0 && <Button label="Mark all read" variant="ghost" size="sm" tooltip="Clear the unread count for this role." onClick={markAll} />}
          </HStack>
          <NotificationList limit={6} onOpen={() => setOpen(false)} />
          <Button label="View all" variant="ghost" size="sm" href="#/notifications" onClick={() => setOpen(false)} />
        </VStack>
      }>
      <Button
        label="Notifications"
        variant="ghost"
        size="sm"
        icon={<Icon icon={Bell} size="sm" />}
        endContent={count > 0 ? <Badge label={String(count)} variant="info" /> : undefined}
        tooltip={NAV_HELP['/notifications']}
      />
    </Popover>
  );
}

/** Full inbox page, reached from "View all" in the dropdown. */
export function NotificationsPage() {
  const role = useRole();
  const db = useDb();
  const { count, markAll } = useMarkAllRead();
  return (
    <Page
      title="Notifications"
      subtitle={role === 'owner' ? 'Every hand-off in the business' : `Hand-offs waiting for ${roleLabel(db, role)}`}
      actions={count > 0 && <Button label="Mark all read" tooltip="Clear the unread count for this role." onClick={markAll} />}>
      <OnCard padding="p-2">
        <NotificationList />
      </OnCard>
    </Page>
  );
}
