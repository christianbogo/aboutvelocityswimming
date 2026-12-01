import CoachPage from "@/components/coach/CoachPage";
import { coachMeets } from "@/lib/coach/meets";

export const metadata = { title: "Coach | Velocity Swimming", robots: { index: false, follow: false } };

export default function Page() {
  return <CoachPage meets={coachMeets} />;
}
