import { defineComponent, nextTick, shallowRef } from 'vue';
import { Alert, useColorScheme } from 'frappe-ui';
import { useDb } from '../domain/store';
import { check } from '../domain/core';
import { staffByPhone } from '../domain/services/hr';
import { Block, Button, TextField, signIn, useAction, useMe } from './shared';
import logo from '../assets/ys-spices-logo.webp';
import logoWhite from '../assets/ys-spices-logo-white.webp';

export const Logo = defineComponent(() => {
  const { resolvedColorScheme } = useColorScheme();
  return () => <img src={resolvedColorScheme.value === 'dark' ? logoWhite : logo} alt="YS Spices" width={96} height={37} class="h-auto w-24" />;
});

/** A narrow page of its own, without any menu. */
const Frame = defineComponent((props: { title: string }, { slots }) => () => (
  <main class="mx-auto flex max-w-md flex-col gap-4 p-4 sm:pt-24">
    <Logo />
    <h1 class="text-2xl font-semibold text-ink-gray-9">{props.title}</h1>
    {slots.default?.()}
  </main>
));

/** In front of every ERP page: the sign-in, or for field staff the way to their own screen. */
export const ErpSignIn = defineComponent(() => () => {
  const me = useMe();
  if (me)
    return (
      <Frame title="Use the phone screen">
        <Block title={me.name}>
          <p class="text-ink-gray-6">The ERP is for office staff. Your visits, attendance and leave are on the phone screen.</p>
          <div class="flex flex-wrap gap-2">
            <Button label="Open phone screen" variant="solid" route="/field" />
            <Button label="Sign out" onClick={() => signIn('')} />
          </div>
        </Block>
      </Frame>
    );
  return (
    <Frame title="YS Spices ERP">
      <SignIn isErp />
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-ink-gray-6">Field staff?</span>
        <Button label="Open phone screen" variant="ghost" route="/field" />
      </div>
    </Frame>
  );
});

export const PhoneSignIn = defineComponent(() => () => (
  <Frame title="YS Spices phone screen">
    <SignIn />
  </Frame>
));

/**
 * Mobile number, then a 6-digit code. The ERP is for office staff; field staff are sent to the phone screen.
 * shortcut: the code is made and shown on this phone, so it proves nothing; send it by SMS and check it on the server once there is one.
 */
const SignIn = defineComponent((props: { isErp?: boolean }) => {
  const { run, alert } = useAction();
  const form = shallowRef<HTMLFormElement>();
  const phone = shallowRef('');
  const typed = shallowRef('');
  const sent = shallowRef<{ employeeId: string; code: string } | null>(null);
  // The button that had the focus is replaced on each step.
  const focusField = () => void nextTick(() => form.value?.querySelector('input')?.focus());
  const send = () => {
    const emp = run((d) => {
      const e = staffByPhone(d, phone.value);
      check(!props.isErp || !e.isField, `${e.name} is field staff. Sign in on the phone screen instead.`);
      return e;
    });
    if (!emp) return;
    typed.value = '';
    sent.value = { employeeId: emp.id, code: String(100000 + Math.floor(Math.random() * 900000)) };
    focusField();
  };
  const verify = ({ employeeId, code }: { employeeId: string; code: string }) => {
    if (run(() => (check(typed.value.replace(/\s/g, '') === code, 'That code is not right. Check it and try again.'), true))) signIn(employeeId);
  };
  return () => {
    // shortcut: tells everyone the Owner's number, so a tester can always get in; remove it with the demo code.
    const owner = props.isErp && useDb().employees.find((e) => e.active && e.role === 'owner' && e.phone && !e.isField);
    return (
      <Block title={sent.value ? 'Enter the code' : 'Sign in'}>
        <form
          ref={form}
          class="flex flex-col gap-4"
          onSubmit={(e: Event) => {
            e.preventDefault();
            if (sent.value) verify(sent.value);
            else send();
          }}>
          {alert()}
          {sent.value ? (
            <>
              <Alert theme="amber" title={`Demo code: ${sent.value.code}`} description="No SMS is sent yet. Type this code to sign in." />
              <TextField key="code" label="6-digit code" isRequired description={`For ${phone.value}`} inputAttrs={{ inputmode: 'numeric', autocomplete: 'one-time-code' }} value={typed.value} onChange={(v) => (typed.value = v)} />
              <Button label="Sign in" type="submit" size="lg" variant="solid" />
              <div class="flex flex-wrap gap-2">
                <Button label="New code" variant="ghost" onClick={send} />
                <Button
                  label="Change number"
                  variant="ghost"
                  onClick={() => {
                    run(() => true); // clears an error about the code
                    sent.value = null;
                    focusField();
                  }}
                />
              </div>
            </>
          ) : (
            <>
              {owner && <Alert theme="blue" title={`Demo: ${owner.phone} signs in as the Owner`} description="Each person signs in with their own number and gets their own role. The Owner finds the numbers in Employees." />}
              <TextField key="phone" label="Mobile number" isRequired description="The number your manager has for you in Employees" inputAttrs={{ type: 'tel', inputmode: 'tel', autocomplete: 'tel' }} value={phone.value} onChange={(v) => (phone.value = v)} />
              <Button label="Get code" type="submit" size="lg" variant="solid" />
            </>
          )}
        </form>
      </Block>
    );
  };
});
