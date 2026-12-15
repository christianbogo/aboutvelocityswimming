import Overview from "@/components/Overview";
import HomeTeam from "@/components/collection/HomeTeam";
import YouthDevelopment from "@/components/YouthDevelopment";
import Programs from "@/components/Programs";
import VelocityInAction from "@/components/VelocityInAction";
import Leadership from "@/components/Leadership";
import MastersProgram from "@/components/MastersProgram";
import InstagramFeed from "@/components/InstagramFeed";
import Footer from "@/components/Footer";
import { getPublicTeamProgress } from "@/lib/times/team-goal";

export const revalidate = 300;

export default async function Home() {
  const progress = await getPublicTeamProgress();
  return (
    <main>
      <HomeTeam progress={progress}>
        <Overview />
      </HomeTeam>
      <YouthDevelopment />
      <Programs />
      <VelocityInAction />
      <Leadership />
      <MastersProgram />
      <InstagramFeed />
      <Footer />
    </main>
  );
}
