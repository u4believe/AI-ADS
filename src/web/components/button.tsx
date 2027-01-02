'use client';
/**
 * Buttons that answer a tap: a hand pointer and a lift under the mouse, a press when clicked, and a spinner until the work
 * or the next page arrives. A second tap while waiting does nothing.
 */
import Link, { useLinkStatus } from 'next/link';
import { useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { buttonClass } from './button-class.ts';

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <span aria-hidden className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
}

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttonClass; /** Shown while waiting, in place of the label. */ busy?: string };

export function Button({ children, variant = 'primary', className = '', busy, disabled, onClick, ...rest }: Props) {
  const { pending } = useFormStatus();
  const [clicked, setClicked] = useState(false);
  useEffect(() => { if (!pending) setClicked(false); }, [pending]);
  const waiting = pending && clicked && rest.type !== 'button';
  return (
    <button {...rest} disabled={disabled || (pending && rest.type !== 'button')} aria-busy={waiting || undefined}
      onClick={(e) => { setClicked(true); onClick?.(e); }} className={`${buttonClass[variant]} ${waiting ? 'disabled:cursor-progress disabled:opacity-80' : ''} ${className}`}>
      {waiting && <Spinner className={variant === 'text' ? 'h-3.5 w-3.5' : undefined} />}{waiting && busy ? busy : children}
    </button>
  );
}

/** Goes inside a Link: a spinner once the next page is taking a moment (the delay avoids a flash on quick ones). */
export function LinkWait({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  const { pending } = useLinkStatus();
  return pending ? <span role="status" className="link-wait inline-flex"><Spinner className={className} /><span className="sr-only">Opening</span></span> : null;
}

export function ButtonLink({ href, children, variant = 'primary', className = '' }: { href: string; children: React.ReactNode; variant?: keyof typeof buttonClass; className?: string }) {
  return <Link href={href} className={`${buttonClass[variant]} ${className}`}>{children}<LinkWait className="h-4 w-4" /></Link>;
}
