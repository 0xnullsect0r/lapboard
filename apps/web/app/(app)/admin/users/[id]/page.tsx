import { notFound } from "next/navigation";
import { DeleteUserForm, QuotaForm } from "@/components/admin/AdminUserActions";
import { ActionButton } from "@/components/forms";
import { btnDanger, btnGhost } from "@/components/styles";
import { Back, PageHead, Panel, Readout } from "@/components/ui";
import { adminUser, auditLog, pageAdmin } from "@/lib/admin";
import { getSettings } from "@/lib/db";
import { fmtBytes, fmtDate, fmtDateTime } from "@/lib/format";
import { computeUsage, GB } from "@/lib/quota";

export default async function AdminUser({ params }: { params: Promise<{ id: string }> }) {
  const me = await pageAdmin();
  const tz = getSettings(me.id).timezone;
  const id = Number((await params).id);
  const u = Number.isInteger(id) ? adminUser(id) : null;
  if (!u) notFound();
  const usage = computeUsage(id);
  const url = `/api/admin/users/${id}`;
  const recent = auditLog({ user: String(id) }).rows.slice(0, 15);
  const self = me.id === id;
  return (
    <>
      <PageHead
        eyebrow={<Back href="/admin">Users</Back>}
        title={u.email}
        meta={`#${u.id}${u.name ? ` · ${u.name}` : ""} · ${u.role}${u.disabled ? " · disabled" : ""} · joined ${fmtDate(u.created_at, tz)}`}
        right={
          <a href={`/admin/users/${id}/view`} className={btnGhost}>
            View as (read-only)
          </a>
        }
      />
      <dl className="mb-10 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5 md:grid-cols-4">
        <Readout size="sm" label="Storage" value={`${fmtBytes(u.used)} / ${fmtBytes(u.quota)}`} sub={`Raw video ${fmtBytes(usage.video)} · overlays ${fmtBytes(usage.render)} · telemetry ${fmtBytes(usage.telemetry)}`} />
        <Readout size="sm" label="Sessions" value={u.sessions} />
        <Readout size="sm" label="Email" value={u.verified ? "Verified" : "Not verified"} tone={u.verified ? "fg" : "crit"} />
        <Readout size="sm" label="Two-factor" value={u.twoFactor ? "On" : "Off"} sub={u.twoFactor ? `${u.totp ? "TOTP" : ""}${u.totp && u.passkeys ? " · " : ""}${u.passkeys ? `${u.passkeys} passkey(s)` : ""}` : undefined} />
        <Readout size="sm" label="Last seen" value={u.last_seen ? fmtDateTime(u.last_seen, tz) : "Never"} />
      </dl>

      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <Panel title="Quota">
          <QuotaForm id={id} gb={+(u.quota / GB).toFixed(2)} />
        </Panel>
        <Panel title="Account">
          <div className="flex flex-wrap gap-2">
            {!u.verified && (
              <>
                <ActionButton url={url} body={{ action: "resend_verification" }}>
                  Resend verification
                </ActionButton>
                <ActionButton url={url} body={{ action: "mark_verified" }}>
                  Mark verified
                </ActionButton>
              </>
            )}
            {u.twoFactor && (
              <ActionButton url={url} body={{ action: "reset_2fa" }} confirm="Click again: clears TOTP, passkeys and recovery codes">
                Reset 2FA
              </ActionButton>
            )}
            {!self &&
              (u.disabled ? (
                <ActionButton url={url} body={{ action: "enable" }}>
                  Enable account
                </ActionButton>
              ) : (
                <ActionButton url={url} body={{ action: "disable" }} confirm="Click again: signs out everywhere, unpairs phones" className={btnDanger}>
                  Disable account
                </ActionButton>
              ))}
          </div>
          <p className="mt-3 text-xs text-paper">Disabling signs the account out everywhere and unpairs its phones; enabling lets it sign in again.</p>
        </Panel>
        <Panel title="Recent activity">
          <ul className="grid gap-1.5 text-[13px]">
            {recent.length === 0 && <li className="text-paper">Nothing in the audit log.</li>}
            {recent.map((r) => (
              <li key={r.id} className="text-paper">
                <span className="text-bone">{r.action}</span> · {fmtDateTime(r.at, tz)}
                {r.detail && ` · ${r.detail}`}
              </li>
            ))}
          </ul>
          <a href={`/admin/audit?user=${id}`} className="mt-3 inline-block text-[13px] text-accent-bright hover:underline">
            Full audit log
          </a>
        </Panel>
        {!self && (
          <Panel title="Delete account">
            <p className="mb-3 text-[13px] text-paper">Deletes the account, its sessions, files, overlay videos, tracks and phones. It can&apos;t be undone.</p>
            <DeleteUserForm id={id} email={u.email} />
          </Panel>
        )}
      </div>
    </>
  );
}
