import Footer from "@/components/Footer";
import PublicRecordsSkeleton from "@/components/PublicRecordsSkeleton";
import styles from "@/components/PublicRecords.module.css";

export default function Loading() {
  return (
    <>
      <main className={styles.page}>
        <PublicRecordsSkeleton />
      </main>
      <Footer />
    </>
  );
}
