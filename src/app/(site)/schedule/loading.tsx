import Footer from "@/components/Footer";
import ScheduleCalendarSkeleton from "@/components/ScheduleCalendarSkeleton";
import styles from "@/components/ScheduleCalendar.module.css";

export default function Loading() {
  return (
    <>
      <main className={styles.page}><ScheduleCalendarSkeleton /></main>
      <Footer />
    </>
  );
}
