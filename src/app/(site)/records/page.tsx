import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import Footer from "@/components/Footer";
import PublicRecords from "@/components/PublicRecords";
import PublicRecordsSkeleton from "@/components/PublicRecordsSkeleton";
import styles from "@/components/PublicRecords.module.css";
import { readPublicRecords } from "@/lib/records/server";
import { readRecordsLocation } from "@/lib/records/url-state";

export const metadata: Metadata = {
  title: "Team Records | Velocity Swimming",
  description:
    "Explore Velocity Swimming and Wenatchee Valley Masters records by team, course and age group.",
  alternates: { canonical: "/records" },
};

export default async function RecordsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = await searchParams;
  const location = readRecordsLocation({
    get(key) {
      const value = values[key];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  }, { club: null, masters: null, mastersWenatchee: null, mastersAll: null });
  return (
    <>
      <main className={styles.page}>
        <Suspense fallback={<PublicRecordsSkeleton location={location} />}>
          <InitialRecords />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}

async function InitialRecords() {
  // Render the requested team on the server while sharing the cached boards
  // across visitors. A failed initial load is never baked into a static page.
  await connection();
  const records = await readPublicRecords();
  return <PublicRecords records={records} />;
}
