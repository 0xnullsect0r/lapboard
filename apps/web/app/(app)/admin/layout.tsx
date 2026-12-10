import { pageAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** /admin: role admin only (the proxy checks the cookie's claim, this the database role). */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await pageAdmin();
  return (
    <>
      <nav aria-label="Admin" className="mb-8 flex gap-6 overflow-x-auto border-b border-line">
        <span className="label inline-flex min-h-11 items-center">Admin</span>
        <a href="/admin" className="nav-link">
          Users
        </a>
        <a href="/admin/health" className="nav-link">
          Health
        </a>
        <a href="/admin/audit" className="nav-link">
          Audit log
        </a>
      </nav>
      {children}
    </>
  );
}
