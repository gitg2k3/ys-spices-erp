import type { FunctionalComponent } from 'vue';
import { Button as FrappeButton, type ButtonProps } from 'frappe-ui';

/** frappe-ui's own Button; it accepts click listeners without declaring them, which TSX has to be told. */
export const Button = FrappeButton as unknown as FunctionalComponent<ButtonProps & { onClick?: (e: MouseEvent) => void }>;
