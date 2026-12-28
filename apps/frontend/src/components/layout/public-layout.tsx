import type { ReactNode } from "react";
import { Footer } from "./footer";
import { Header } from "./header";

export function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      <main id="main" className="flex-1 bg-surface">
        {children}
      </main>
      <Footer />
    </>
  );
}
