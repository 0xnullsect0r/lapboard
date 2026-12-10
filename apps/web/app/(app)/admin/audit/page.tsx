import { btnGhost, inputCls } from "@/components/styles";
import { PageHead } from "@/components/ui";
import { auditLog, pageAdmin } from "@/lib/admin";
import { getSettings } from "@/lib/db";
import { fmtDateTime } from "@/lib/format";

const KINDS = [
  ["", "Everything"],
  ["auth.login", "Sign-ins (ok and failed)"],
  ["auth.login_failed", "Failed sign-ins"],
  ["auth.", "All account events"],
  ["admin.", "Admin actions"],
  ["admin.view_as", "View as"],
  ["device.", "Phones"],
] as const;

export default async function AdminAudit({ searchParams }: { searchParams: Promise<{ action?: string; user?: string; page?: string }> }) {
  const me = await pageAdmin();
  const tz = getSettings(me.id).timezone;
  const sp = await searchParams;
  const action = (sp.action ?? "").slice(0, 60);
  const user = (sp.user ?? "").slice(0, 254);
  const log = auditLog({ action, user, page: Number(sp.page) || 1 });
  const href = (page: number) => `/admin/audit?${new URLSearchParams({ ...(action ? { action } : {}), ...(user ? { user } : {}), page: String(page) })}`;
  return (
    <>
      <PageHead eyebrow="Admin" title="Audit log" meta={`${log.total} ${log.total === 1 ? "entry" : "entries"} · page ${log.page} of ${log.pages}`} />
      <form method="get" action="/admin/audit" role="search" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-medium">Action</span>
          <input name="action" list="audit-kinds" defaultValue={action} placeholder="e.g. admin. or auth.login" className={`${inputCls} w-56`} />
          <datalist id="audit-kinds">
            {KINDS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </datalist>
        </label>
        <label className="grid gap-1.5">
          <span className="text-[13px] font-medium">User</span>
          <input name="user" defaultValue={user} placeholder="Email or id" className={`${inputCls} w-56`} />
        </label>
        <button type="submit" className={btnGhost}>
          Filter
        </button>
      </form>
      <div className="overflow-x-auto">
        <table className="dtable text-[13px]">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Action</th>
              <th scope="col">By</th>
              <th scope="col">Account</th>
              <th scope="col">Detail</th>
              <th scope="col">IP</th>
            </tr>
          </thead>
          <tbody>
            {log.rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{fmtDateTime(r.at, tz)}</td>
                <td className="font-mono text-xs">{r.action}</td>
                <td>{r.actor_id != null ? <a href={`/admin/users/${r.actor_id}`}>{r.actor_email ?? `#${r.actor_id}`}</a> : extActor(r.actor_ext) ?? "—"}</td>
                <td>{r.target_user_id != null ? <a href={`/admin/users/${r.target_user_id}`}>{r.target_email ?? `#${r.target_user_id} (deleted)`}</a> : "—"}</td>
                <td className="[overflow-wrap:anywhere] text-paper">{r.detail}</td>
                <td className="font-mono text-xs text-paper">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex gap-3">
        {log.page > 1 && (
          <a href={href(log.page - 1)} className={btnGhost}>
            Newer
          </a>
        )}
        {log.page < log.pages && (
          <a href={href(log.page + 1)} className={btnGhost}>
            Older
          </a>
        )}
      </div>
    </>
  );
}

/** Unified-admin staff (audit.actor_ext): their email, marked as from the unified admin. */
function extActor(raw: string): string | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { email?: unknown };
    return typeof v.email === "string" ? `${v.email} (unified admin)` : null;
  } catch {
    return null;
  }
}
