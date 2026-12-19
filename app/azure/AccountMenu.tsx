"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, LogOut } from "lucide-react";
import { accountInitials, type AzureSessionAccount } from "../../src/client/azureSessionUi";

/**
 * Gate 020O: who is signed in. The header shows only initials. The full name and email
 * appear in the menu after a click, so they are not on screen during screen sharing.
 * Values come from the session status of the person's own account; nothing is stored here.
 */
export function AccountMenu({ account }: { account: AzureSessionAccount | null }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const initials = accountInitials(account);
  const name = account?.name ?? null;
  const email = account?.email ?? null;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); button.current?.focus(); }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full border border-az-ln py-1 pl-1 pr-2 text-az-tx hover:bg-az-rs focus-visible:outline-2 focus-visible:outline-az-ac"
      >
        <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-az-ac text-xs font-bold text-az-on-ac">
          {initials}
        </span>
        <ChevronDown size={14} aria-hidden="true" className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-az-ln bg-az-sf p-4 text-az-tx az-shadow"
        >
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-az-mu">Signed in as</p>
          {name && <p className="mt-1 break-words text-sm font-semibold">{name}</p>}
          {email && <p className={`${name ? "" : "mt-1 font-semibold "}break-all text-sm text-az-mu`}>{email}</p>}
          {!name && !email && <p className="mt-1 text-sm text-az-mu">Your CheckBeforeClick account</p>}
          <p className="mt-2 text-xs text-az-mu">Signed in with Microsoft</p>
          <form action="/auth/azure/logout" method="post" className="mt-3 border-t border-az-ln pt-3">
            <button type="submit" className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-az-ln-strong px-3 py-2 text-xs font-semibold hover:bg-az-rs focus-visible:outline-2 focus-visible:outline-az-ac">
              <LogOut size={15} aria-hidden="true" /> Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
