import Link from "next/link";
import { scopedClasses } from "@/lib/styles";
import styles from "./Overview.module.css";

export default function Overview() {
  return (
    <section id="overview" className={styles.overview}>
      <h2>
        Promoting the development of <em>life skills</em> through the sport of{" "}
        <em>swimming</em> in the greater Wenatchee Valley.
      </h2>
      <p>Fostering excellence, resilience, and community since 1975</p>
      <div className={styles.actions}>
        <Link
          href="/sponsors"
          className={scopedClasses(styles, "btn btn-secondary")}
        >
          Partner With Us
        </Link>
        <a
          href="https://www.gomotionapp.com/team/ievs/page/online-registration1/registration"
          target="_blank"
          rel="noopener noreferrer"
          className={scopedClasses(styles, "btn btn-primary")}
        >
          Join the Team
        </a>
      </div>
    </section>
  );
}
