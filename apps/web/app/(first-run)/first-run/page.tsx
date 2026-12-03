import type { Metadata } from "next";
import { FirstRunForm } from "./FirstRunForm";

export const metadata: Metadata = { title: "First run · Lapboard" };

export default function FirstRunPage() {
  return <FirstRunForm />;
}
