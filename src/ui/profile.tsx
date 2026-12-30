import { Avatar } from '@astryxdesign/core/Avatar';
import {
  DropdownMenu, DropdownMenuGroup, DropdownMenuRadioGroup, DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import type { Role } from '../domain/types';
import { ROLES, roleLabel } from '../domain/permissions';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { useDb } from '../domain/store';
import { pendingTasks } from '../domain/services/tasks';
import { FIELD_HELP, waitingLabel } from './help';

/** Avatar menu in the top bar: who you are acting as (there is no login in the prototype). */
export function ProfileMenu({ role, setRole }: { role: Role; setRole: (r: Role) => void }) {
  const db = useDb();
  // Work out every waiting task once, then count per role.
  const tasks = pendingTasks(db);
  const waiting = (r: Role) => tasks.filter((t) => t.roles.includes(r)).length;
  const dot = (r: Role) => waiting(r) > 0 && <StatusDot variant="error" label={waitingLabel(waiting(r), r === role ? 'you' : roleLabel(db, r))} />;
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      menuWidth={320}
      menuMaxHeight={560}
      button={{
        label: roleLabel(db, role),
        variant: 'ghost',
        size: 'sm',
        icon: <Avatar name={roleLabel(db, role)} size="sm" tooltip={false} status={dot(role)} />,
        tooltip: FIELD_HELP['Acting as'],
      }}>
      <DropdownMenuGroup title="Acting as">
        <DropdownMenuRadioGroup label="Acting as" value={role} onChange={(v) => setRole(v as Role)}>
          {ROLES.map((r) => (
            <DropdownMenuRadioItem key={r} value={r} label={roleLabel(db, r)} description={db.roles?.[r]?.description} endContent={dot(r)} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </DropdownMenu>
  );
}
