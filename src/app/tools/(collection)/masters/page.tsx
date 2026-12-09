import MastersPage from "@/components/collection/MastersPage";
import { toolDirectory } from "@/lib/tool-directory";

export const metadata = {
  title: "Masters | Velocity Swimming",
  description: toolDirectory.masters.description,
};

export default function Page() {
  return <MastersPage />;
}
