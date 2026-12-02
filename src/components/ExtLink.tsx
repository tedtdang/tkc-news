import type { AnchorHTMLAttributes, ReactNode } from "react";
import { isManualUrl } from "../lib/api";

/** Link ra bài gốc. Tin dán tay (không có link thật) thì hiện chữ thường, hoặc ẩn hẳn nếu hideIfManual. */
export default function ExtLink({
  href,
  hideIfManual,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; hideIfManual?: boolean; children: ReactNode }) {
  if (isManualUrl(href)) {
    if (hideIfManual) return null;
    return <span className={rest.className}>{children}</span>;
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  );
}
