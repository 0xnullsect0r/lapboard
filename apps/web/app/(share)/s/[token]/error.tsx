"use client";

import { Empty, PageHead } from "@/components/ui";

/** A share page that couldn't load (most often: too many requests from one network). */
export default function ShareError() {
  return (
    <>
      <PageHead title="This page couldn't load" />
      <div className="max-w-2xl">
        <Empty>Too many requests from your network, or a problem on the server. Wait a minute and reload.</Empty>
      </div>
    </>
  );
}
