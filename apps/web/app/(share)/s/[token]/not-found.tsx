import { Empty, PageHead } from "@/components/ui";

export default function ShareNotFound() {
  return (
    <>
      <PageHead title="This link doesn't work" />
      <div className="max-w-2xl">
        <Empty>The link may have been revoked or expired, or it was copied incompletely. Ask the person who sent it for a new one.</Empty>
      </div>
    </>
  );
}
