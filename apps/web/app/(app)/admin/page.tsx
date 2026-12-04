import { btnGhost, inputCls } from "@/components/styles";
import { PageHead } from "@/components/ui";
import { listUsers, pageAdmin } from "@/lib/admin";
import { getSettings } from "@/lib/db";
import { fmtBytes, fmtDate } from "@/lib/format";

const PAGE = 100;

export default async function AdminUsers({ searchParams }: { searchParams: Promise<{ q?: string; offset?: string }> }) {
  const me = await pageAdmin();
  const tz = getSettings(me.id).timezone;
  const sp = await searchParams;
  const q = (sp.q ?? "").slice(0, 100);
  const offset = Math.max(0, Number(sp.offset) || 0);
  const { rows, total } = listUsers({ q, limit: PAGE, offset });
  const more = (o: number) => `/admin?${new URLSearchParams({ ...(q ? { q } : {}), offset: String(o) })}`;
  return (
    <>
      <PageHead eyebrow="Admin" title="Users" meta={`${total} ${total === 1 ? "account" : "accounts"}${q ? ` matching “${q}”` : ""}`} />
      <form method="get" action="/admin" role="search" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 basis-60 gap-1.5 sm:max-w-sm">
          <span className="text-[13px] font-medium">Search</span>
          <input name="q" type="search" defaultValue={q} placeholder="Email, name or id" className={inputCls} />
        </label>
        <button type="submit" className={btnGhost}>
          Search
        </button>
      </form>
      <div className="overflow-x-auto">
        <table className="dtable text-[13px]">
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Verified</th>
              <th scope="col">2FA</th>
              <th scope="col">Created</th>
              <th scope="col">Last seen</th>
              <th scope="col" className="num">Sessions</th>
              <th scope="col" className="num">Storage</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="[overflow-wrap:anywhere]">
                  <a href={`/admin/users/${u.id}`} className="font-medium text-fg hover:underline">
                    {u.email}
                  </a>
                  {u.name && <span className="text-muted"> · {u.name}</span>}
                  {u.role === "admin" && <span className="ml-2 rounded-sm bg-panel-2 px-1.5 py-0.5 text-xs text-muted">admin</span>}
                  {u.disabled && <span className="ml-2 rounded-sm bg-panel-2 px-1.5 py-0.5 text-xs text-crit">disabled</span>}
                </td>
                <td>{u.verified ? "Yes" : <span className="text-crit">No</span>}</td>
                <td>{u.twoFactor ? [u.totp && "TOTP", u.passkeys && `${u.passkeys} passkey${u.passkeys > 1 ? "s" : ""}`].filter(Boolean).join(", ") : "Off"}</td>
                <td className="whitespace-nowrap">{fmtDate(u.created_at, tz)}</td>
                <td className="whitespace-nowrap">{u.last_seen ? fmtDate(u.last_seen, tz) : "—"}</td>
                <td className="num">{u.sessions}</td>
                <td className={`num whitespace-nowrap ${u.used >= u.quota * 0.9 ? "text-crit" : ""}`}>
                  {fmtBytes(u.used)} / {fmtBytes(u.quota)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex gap-3">
        {offset > 0 && (
          <a href={more(Math.max(0, offset - PAGE))} className={btnGhost}>
            Previous
          </a>
        )}
        {offset + rows.length < total && (
          <a href={more(offset + PAGE)} className={btnGhost}>
            Next
          </a>
        )}
      </div>
    </>
  );
}
