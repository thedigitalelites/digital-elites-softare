import type { ReactNode } from "react";
import { Wordmark } from "./ui";

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "The Digital Elites";

/** Frame for the sign-in, setup and password pages: the brand's dark strip, wordmark, one column. */
export function AuthShell({
  title,
  intro,
  children,
  footer,
  wide = false,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** A wider column, for account pages that hold a table. */
  wide?: boolean;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <div className="h-2.5 bg-bar" />
      <div className={`mx-auto w-full flex-1 px-6 pb-16 pt-14 ${wide ? "max-w-[52rem]" : "max-w-[26rem]"}`}>
        <Wordmark name={appName} />
        <div className="mt-10 h-[3px] w-10 rounded-full bg-brand" aria-hidden />
        <h1 className="page-title mt-4">{title}</h1>
        {intro ? <p className="mt-2 text-muted">{intro}</p> : null}
        <div className="mt-7">{children}</div>
        {footer ? <div className="mt-6 text-muted">{footer}</div> : null}
      </div>
    </div>
  );
}
