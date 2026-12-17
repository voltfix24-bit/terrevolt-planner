import { initialen } from "@/lib/planning-types";

export function Avatar({ naam, size = 34, conflict = false, title }: { naam: string; size?: number; conflict?: boolean; title?: string }) {
  return (
    <span
      className="ov-avatar"
      data-conflict={conflict ? "1" : "0"}
      title={title ?? naam}
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.36)) }}
    >
      {initialen(naam)}
    </span>
  );
}
