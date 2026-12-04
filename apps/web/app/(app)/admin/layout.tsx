import { pageAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** /admin: role admin only (the proxy checks the cookie's claim, this the database role). */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await pageAdmin();
  return (
    <>
      <nav aria-label="Admin" className="-mx-4 mb-6 flex gap-5 overflow-x-auto border-b border-line px-4 text-sm sm:mx-0 sm:px-0">
        <span className="inline-flex min-h-10 items-center font-semibold text-muted">Admin</span>
        <a href="/admin" className="inline-flex min-h-10 items-center text-muted hover:text-fg">
          Users
        </a>
        <a href="/admin/health" className="inline-flex min-h-10 items-center text-muted hover:text-fg">
          Health
        </a>
        <a href="/admin/audit" className="inline-flex min-h-10 items-center text-muted hover:text-fg">
          Audit log
        </a>
      </nav>
      {children}
    </>
  );
}
