/**
 * Host UI components, stubbed for the offline screenshot harness.
 */
import type { ReactNode } from "react";

export function Markdown({ children }: { children: string }) {
  return <div style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.5 }}>{children}</div>;
}

export function useToast() {
  return {
    show: (message: string) => console.log("[toast]", message),
    error: (message: string) => console.log("[toast:error]", message),
  };
}

export async function copyText(text: string): Promise<void> {
  console.log("[copy]", text.slice(0, 40));
}

export const Loading = () => <div>…</div>;
const ModalImpl = ({ children, open }: { children: ReactNode; open: boolean }) =>
  open ? (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.9)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {children}
    </div>
  ) : null;
ModalImpl.Content = ({ children }: { children: ReactNode }) => <div style={{ maxHeight: "90vh", overflow: "auto" }}>{children}</div>;
export const Modal = ModalImpl as unknown as { (props: { children: ReactNode; open: boolean }): ReactNode; Content: (props: { children: ReactNode }) => ReactNode };
export const ScrollView = ({ children }: { children: ReactNode }) => <div>{children}</div>;
export const Icon = () => null;
export const SidebarRow = () => null;
export const SettingsGroup = ({ children }: { children: ReactNode }) => <div>{children}</div>;
export const SettingsSection = ({ children }: { children: ReactNode }) => <div>{children}</div>;
