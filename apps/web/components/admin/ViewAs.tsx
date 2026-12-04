import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { auditViewAs, pageAdmin } from "@/lib/admin";
import { getUserById, type User } from "@/lib/users";

/**
 * Admin "view as" (docs/spec/accounts.md): read-only pages of another user's data under
 * /admin/users/:id/view/…. Every page view is audited. These pages render plain markup
 * with no forms or write buttons; the normal write APIs stay scoped to the admin's own
 * uid, so another user's ids are 404 there whatever a page might send.
 */
export async function viewAs(rawId: string, what: string): Promise<{ admin: User; target: User; base: string }> {
  const admin = await pageAdmin();
  const id = Number(rawId);
  const target = Number.isInteger(id) ? getUserById(id) : null;
  if (!target) notFound();
  let ip: string | undefined;
  try {
    ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
  } catch {
    // outside a request (tests)
  }
  auditViewAs(admin.id, target.id, what, ip);
  return { admin, target, base: `/admin/users/${target.id}/view` };
}

export function ViewAsBanner({ target, base }: { target: User; base: string }) {
  return (
    <div role="note" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-accent/60 bg-accent-soft px-4 py-3 text-sm">
      <span className="font-semibold">Viewing as {target.email}</span>
      <span className="text-muted">Read-only. This view is recorded in the audit log.</span>
      <span className="ml-auto flex gap-4">
        <a href={base} className="hover:underline">
          Sessions
        </a>
        <a href={`${base}/tracks`} className="hover:underline">
          Tracks
        </a>
        <a href={`/admin/users/${target.id}`} className="hover:underline">
          Back to admin
        </a>
      </span>
    </div>
  );
}
