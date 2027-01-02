/** The looks of a button, shared by real buttons, links and file pickers, on the server and in the browser. */
const base = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-[18px] py-2.5 text-sm font-semibold transition duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-page active:scale-[0.97] active:shadow-none disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:translate-y-0 disabled:active:scale-100';
const lift = 'hover:-translate-y-0.5 hover:shadow-lg hover:shadow-ink/20 active:translate-y-0';
export const buttonClass = {
  primary: `${base} ${lift} bg-ink text-on-ink hover:bg-ink/85`,
  accent: `${base} ${lift} bg-ink text-on-ink hover:bg-ink/85`,
  secondary: `${base} ${lift} border border-line-strong bg-card text-ink hover:border-ink hover:bg-raised`,
  danger: `${base} ${lift} bg-[#b83a2d] text-[#fff] hover:bg-[#9c2f24]`,
  text: 'inline-flex cursor-pointer items-center gap-1.5 rounded text-sm text-muted underline decoration-line-strong underline-offset-4 transition hover:text-ink hover:decoration-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand active:opacity-60 disabled:cursor-progress disabled:opacity-60',
};
