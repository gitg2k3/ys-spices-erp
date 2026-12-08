import { Avatar } from '@astryxdesign/core/Avatar';
import {
  DropdownMenu, DropdownMenuGroup, DropdownMenuRadioGroup, DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import type { Role } from '../domain/types';
import { ROLE_LABELS } from '../domain/permissions';
import { FIELD_HELP, ROLE_HELP } from './help';

/** Avatar menu in the top bar: who you are acting as (there is no login in the prototype). */
export function ProfileMenu({ role, setRole }: { role: Role; setRole: (r: Role) => void }) {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      menuWidth={320}
      menuMaxHeight={560}
      button={{
        label: ROLE_LABELS[role],
        variant: 'ghost',
        size: 'sm',
        icon: <Avatar name={ROLE_LABELS[role]} size="sm" tooltip={false} />,
        tooltip: FIELD_HELP['Acting as'],
      }}>
      <DropdownMenuGroup title="Acting as">
        <DropdownMenuRadioGroup label="Acting as" value={role} onChange={(v) => setRole(v as Role)}>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
            <DropdownMenuRadioItem key={r} value={r} label={ROLE_LABELS[r]} description={ROLE_HELP[r]} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </DropdownMenu>
  );
}
