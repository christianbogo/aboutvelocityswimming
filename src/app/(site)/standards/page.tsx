import type { Metadata } from "next";
import Footer from "@/components/Footer";
import StandardsPage from "@/components/collection/StandardsPage";

export const metadata: Metadata = {
  title: "Time Standards | Velocity Swimming",
  description:
    "Find swimming time standards by course, gender, age group, and tier. Explore motivational times and meet qualifying cuts.",
  alternates: { canonical: "/standards" },
};

export default function Page() {
  return (
    <>
      <StandardsPage />
      <Footer />
    </>
  );
}
