import type { Metadata } from "next";
import AdminDashboard from "@/components/AdminDashboard";

export const metadata: Metadata = {
  title: "管理画面｜ウバログ",
};

export default function AdminPage() {
  return <AdminDashboard />;
}
